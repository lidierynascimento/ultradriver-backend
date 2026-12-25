import { DurableObject } from "cloudflare:workers";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const validId = (id) => typeof id === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(id);
const validKind = (kind) => kind === "trip" || kind === "driver";
const now = () => Math.floor(Date.now() / 1000);

function decodeBase64Url(value) {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error("Invalid encoding");
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
}

async function verifySignature(secret, message, signature) {
  try {
    const key = await crypto.subtle.importKey(
      "raw", encoder.encode(secret),
      { name: "HMAC", hash: "SHA-256" }, false, ["verify"]
    );
    return await crypto.subtle.verify(
      "HMAC", key, decodeBase64Url(signature), encoder.encode(message)
    );
  } catch {
    return false;
  }
}

async function readTicket(ticket, secret) {
  try {
    if (ticket.length > 2048) return null;
    const parts = ticket.split(".");
    if (parts.length !== 2) return null;
    const [payload, signature] = parts;
    if (!await verifySignature(secret, "ticket." + payload, signature)) return null;
    const data = JSON.parse(decoder.decode(decodeBase64Url(payload)));
    if (!data || !validKind(data.kind) || !validId(data.id)) return null;
    if (!Number.isSafeInteger(data.exp) || data.exp <= now() || data.exp > now() + 300) return null;
    return data;
  } catch {
    return null;
  }
}

async function readLimitedBody(request, limit = 16384) {
  const reader = request.body?.getReader();
  if (!reader) return "";
  const chunks = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw new Error("Body too large");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return decoder.decode(bytes);
}

class Room extends DurableObject {
  async fetch(request) {
    if (request.headers.get("Upgrade")?.toLowerCase() === "websocket") {
      const [client, server] = Object.values(new WebSocketPair());
      this.ctx.acceptWebSocket(server);
      server.send(JSON.stringify({ type: "connected" }));
      return new Response(null, { status: 101, webSocket: client });
    }
    if (request.method === "POST") {
      const message = await request.text();
      let delivered = 0;
      for (const socket of this.ctx.getWebSockets()) {
        try {
          socket.send(message);
          delivered++;
        } catch {
          // Uma conexão encerrada não impede as demais.
        }
      }
      return Response.json({ ok: true, delivered });
    }
    return new Response("Method not allowed", { status: 405 });
  }

  webSocketMessage(socket, message) {
    if (message === "ping") socket.send("pong");
  }
}

export class TripRoom extends Room {}
export class DriverRoom extends Room {}

function roomFor(env, kind, id) {
  const binding = kind === "trip" ? env.TRIP_ROOM : env.DRIVER_ROOM;
  return binding.get(binding.idFromName(id));
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/health" && request.method === "GET") {
      return Response.json({ service: "ultradriver-realtime", status: "ok" });
    }
    if (!env.REALTIME_SECRET) {
      return new Response("Service not configured", { status: 503 });
    }

    if (url.pathname === "/connect" && request.method === "GET" &&
        request.headers.get("Upgrade")?.toLowerCase() === "websocket") {
      const ticket = await readTicket(url.searchParams.get("ticket") || "", env.REALTIME_SECRET);
      if (!ticket) return new Response("Unauthorized", { status: 401 });
      return roomFor(env, ticket.kind, ticket.id).fetch(request);
    }

    if (url.pathname === "/publish" && request.method === "POST") {
      const signature = request.headers.get("X-Publish-Signature");
      if (!signature) return new Response("Unauthorized", { status: 401 });
      let body;
      try {
        body = await readLimitedBody(request);
      } catch {
        return new Response("Payload too large or invalid", { status: 413 });
      }
      if (!await verifySignature(env.REALTIME_SECRET, "publish." + body, signature)) {
        return new Response("Unauthorized", { status: 401 });
      }
      let data;
      try {
        data = JSON.parse(body);
      } catch {
        return new Response("Invalid JSON", { status: 400 });
      }
      if (!data || !validKind(data.kind) || !validId(data.id) ||
          !data.event || typeof data.event !== "object" || Array.isArray(data.event) ||
          !Number.isSafeInteger(data.ts) || Math.abs(now() - data.ts) > 60) {
        return new Response("Invalid event", { status: 400 });
      }
      return roomFor(env, data.kind, data.id).fetch(
        new Request("https://room.internal/event", {
          method: "POST", body: JSON.stringify(data.event)
        })
      );
    }
    return new Response("Not found", { status: 404 });
  }
};
