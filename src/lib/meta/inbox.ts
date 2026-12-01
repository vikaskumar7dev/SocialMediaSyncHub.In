import "server-only";
import { graph, MetaApiError, type Paged } from "./graph";
import type { OwnedAccount } from "./accounts";

// Messenger and Instagram DMs both go through the Facebook Page's conversations endpoint.
// Requires pages_messaging (+ instagram_manage_messages for Instagram).

export type Conversation = {
  id: string;
  updatedAt: string;
  unread: number;
  participant: { id: string; name: string };
  snippet: string;
  lastFromMe: boolean;
};

export type Message = {
  id: string;
  text: string;
  fromId: string;
  fromName: string;
  createdAt: string;
  attachments: { type: string; url: string | null; name: string | null }[];
};

type RawMessage = {
  id: string;
  message?: string;
  created_time: string;
  from?: { id: string; name?: string; username?: string };
  attachments?: {
    data: {
      mime_type?: string;
      name?: string;
      image_data?: { url: string };
      file_url?: string;
      video_data?: { url: string };
    }[];
  };
};

type RawConversation = {
  id: string;
  updated_time: string;
  unread_count?: number;
  participants?: { data: { id: string; name?: string; username?: string }[] };
  messages?: { data: RawMessage[] };
};

/** The Page id/token that owns the inbox for this account (Instagram uses its linked Page). */
function inboxOwner(acc: OwnedAccount) {
  if (acc.platform === "FACEBOOK")
    return {
      pageId: acc.externalId,
      me: acc.externalId,
      platform: "messenger" as const,
    };
  if (acc.platform === "INSTAGRAM" && acc.pageId)
    return {
      pageId: acc.pageId,
      me: acc.externalId,
      platform: "instagram" as const,
    };
  // Instagram Login accounts (no Page): conversations live on the Instagram account itself (graph.instagram.com).
  if (acc.platform === "INSTAGRAM")
    return {
      pageId: acc.externalId,
      me: acc.externalId,
      platform: "instagram" as const,
    };
  throw new Error("This account has no inbox.");
}

export class InboxTooSlowError extends Error {}

/** Meta can take 20+ seconds (or time out) listing very large Instagram inboxes; don't hang the page. */
function withTimeout<T>(p: Promise<T>, ms: number) {
  return Promise.race([
    p,
    new Promise<never>((_, reject) =>
      setTimeout(
        () => reject(new InboxTooSlowError("Meta is taking too long to list this inbox (it's very large). Try again in a minute, or answer from the app.")),
        ms,
      ),
    ),
  ]);
}

export async function listConversations(acc: OwnedAccount, limit = 25): Promise<Conversation[]> {
  const o = inboxOwner(acc);
  const res = await withTimeout(
    graph.get<Paged<RawConversation>>(`${o.pageId}/conversations`, acc.token, {
      platform: o.platform,
      fields: "id,updated_time,unread_count,participants,messages.limit(1){message,from,created_time}",
      // Smaller pages for Instagram: Meta rejects large requests on busy inboxes.
      limit: o.platform === "instagram" ? Math.min(limit, 10) : limit,
    }),
    20_000,
  ).catch((e) => {
    if (e instanceof MetaApiError && (e.code === 1 || e.code === -2)) {
      throw new InboxTooSlowError(
        "Meta couldn't list this inbox right now (it's very large and their server timed out). Try again in a minute, or answer from the app.",
      );
    }
    throw e;
  });
  return res.data.map((c) => {
    const other = c.participants?.data.find((p) => p.id !== o.me && p.id !== o.pageId) ?? c.participants?.data[0];
    const last = c.messages?.data[0];
    return {
      id: c.id,
      updatedAt: c.updated_time,
      unread: c.unread_count ?? 0,
      participant: {
        id: other?.id ?? "",
        name: other?.name ?? (other?.username ? `@${other.username}` : "Unknown"),
      },
      snippet: last?.message || (last ? "Attachment" : ""),
      lastFromMe: !!last?.from && (last.from.id === o.me || last.from.id === o.pageId),
    };
  });
}

export async function getThread(acc: OwnedAccount, conversationId: string) {
  const o = inboxOwner(acc);
  const res = await graph.get<{
    messages?: { data: RawMessage[] };
    participants?: RawConversation["participants"];
  }>(conversationId, acc.token, {
    fields: "participants,messages.limit(40){id,message,from,created_time,attachments{mime_type,name,image_data,file_url,video_data}}",
  });
  const messages: Message[] = (res.messages?.data ?? [])
    .map((m) => ({
      id: m.id,
      text: m.message ?? "",
      fromId: m.from?.id ?? "",
      fromName: m.from?.name ?? (m.from?.username ? `@${m.from.username}` : ""),
      createdAt: m.created_time,
      attachments: (m.attachments?.data ?? []).map((a) => ({
        type: a.mime_type ?? "file",
        url: a.image_data?.url ?? a.video_data?.url ?? a.file_url ?? null,
        name: a.name ?? null,
      })),
    }))
    .reverse(); // oldest first
  const other = res.participants?.data.find((p) => p.id !== o.me && p.id !== o.pageId);
  // Meta only allows free-form replies within 24 hours of the customer's last message.
  const lastFromThem = [...messages].reverse().find((m) => m.fromId && m.fromId !== o.me && m.fromId !== o.pageId);
  const windowOpen = lastFromThem ? Date.now() - new Date(lastFromThem.createdAt).getTime() < 24 * 3600_000 : false;
  return {
    messages,
    me: [o.me, o.pageId],
    recipient: other
      ? {
          id: other.id,
          name: other.name ?? (other.username ? `@${other.username}` : "Unknown"),
        }
      : null,
    windowOpen,
    lastFromThemAt: lastFromThem?.createdAt ?? null,
  };
}

export async function sendReply(acc: OwnedAccount, recipientId: string, text: string) {
  const o = inboxOwner(acc);
  return graph.post<{ message_id: string }>(`${o.pageId}/messages`, acc.token, {
    recipient: JSON.stringify({ id: recipientId }),
    message: JSON.stringify({ text }),
    messaging_type: "RESPONSE",
  });
}

/** True when Meta refused because the inbox permissions haven't been granted (yet). */
export function isInboxPermissionError(e: unknown) {
  return e instanceof MetaApiError && (e.code === 10 || e.code === 200 || e.code === 230 || e.code === 3 || /permission/i.test(e.message));
}
