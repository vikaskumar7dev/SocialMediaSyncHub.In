import "server-only";
import { prisma } from "@/lib/db";
import { decrypt } from "@/lib/crypto";
import { MetaApiError, graph, errorMessage, type Paged } from "./graph";

// WhatsApp Business Platform (Cloud API) through the user's Facebook login.
// Requires whatsapp_business_management (read) and whatsapp_business_messaging (send).

export type WabaPhone = {
  id: string;
  display: string;
  verifiedName: string | null;
  quality: string | null;
  nameStatus: string | null;
  limitTier: string | null;
  verification: string | null;
};

export type WabaTemplate = {
  id: string;
  name: string;
  status: string;
  category: string;
  language: string;
  body: string;
  /** Number of {{n}} placeholders in the body (sending them isn't supported here yet). */
  variables: number;
};

export type Waba = {
  id: string;
  name: string;
  business: string;
  phones: WabaPhone[];
  templates: WabaTemplate[];
  profile: {
    about?: string;
    description?: string;
    email?: string;
    websites?: string[];
    vertical?: string;
    picture?: string;
  } | null;
  /** Why the business profile couldn't be read (e.g. missing permission), if it couldn't. */
  profileError?: string;
  error?: string;
};

export async function userFacebookToken(userId: string) {
  const conn = await prisma.metaConnection.findFirst({
    where: { userId, kind: "FACEBOOK" },
    orderBy: { updatedAt: "desc" },
  });
  return conn ? { token: decrypt(conn.userTokenEnc), scopes: conn.scopes.split(",") } : null;
}

type BizResp = Paged<{
  id: string;
  name: string;
  owned_whatsapp_business_accounts?: { data: { id: string; name: string }[] };
  client_whatsapp_business_accounts?: { data: { id: string; name: string }[] };
}>;

export async function listWhatsApp(token: string): Promise<Waba[]> {
  const biz = await graph.get<BizResp>("me/businesses", token, {
    fields: "id,name,owned_whatsapp_business_accounts{id,name},client_whatsapp_business_accounts{id,name}",
    limit: 50,
  });

  const found = new Map<string, { id: string; name: string; business: string }>();
  for (const b of biz.data) {
    for (const w of [...(b.owned_whatsapp_business_accounts?.data ?? []), ...(b.client_whatsapp_business_accounts?.data ?? [])]) {
      if (!found.has(w.id)) found.set(w.id, { ...w, business: b.name });
    }
  }

  return Promise.all(
    [...found.values()].map(async (w): Promise<Waba> => {
      try {
        const [phones, templates] = await Promise.all([
          graph.get<
            Paged<{
              id: string;
              display_phone_number: string;
              verified_name?: string;
              quality_rating?: string;
              name_status?: string;
              messaging_limit_tier?: string;
              code_verification_status?: string;
            }>
          >(`${w.id}/phone_numbers`, token, {
            fields: "id,display_phone_number,verified_name,quality_rating,name_status,messaging_limit_tier,code_verification_status",
          }),
          graph.get<
            Paged<{
              id: string;
              name: string;
              status: string;
              category: string;
              language: string;
              components?: { type: string; text?: string }[];
            }>
          >(`${w.id}/message_templates`, token, {
            fields: "id,name,status,category,language,components",
            limit: 100,
          }),
        ]);
        const firstPhone = phones.data[0];
        let profileError: string | undefined;
        const profile = firstPhone
          ? await graph
              .get<{
                data: {
                  about?: string;
                  description?: string;
                  email?: string;
                  websites?: string[];
                  vertical?: string;
                  profile_picture_url?: string;
                }[];
              }>(`${firstPhone.id}/whatsapp_business_profile`, token, {
                fields: "about,description,email,websites,vertical,profile_picture_url",
              })
              .then((r) => (r.data[0] ? { ...r.data[0], picture: r.data[0].profile_picture_url } : null))
              .catch((e) => {
                profileError =
                  e instanceof MetaApiError && e.isPermissionError
                    ? "Meta didn't give this app access to the business profile. In your Meta app, add the WhatsApp product and make sure this app is assigned to the WhatsApp Business Account (Business settings → Apps)."
                    : errorMessage(e);
                return null;
              })
          : null;
        return {
          ...w,
          phones: phones.data.map((p) => ({
            id: p.id,
            display: p.display_phone_number,
            verifiedName: p.verified_name ?? null,
            quality: p.quality_rating ?? null,
            nameStatus: p.name_status ?? null,
            limitTier: p.messaging_limit_tier ?? null,
            verification: p.code_verification_status ?? null,
          })),
          templates: templates.data.map((t) => {
            const body = t.components?.find((c) => c.type === "BODY")?.text ?? "";
            return {
              id: t.id,
              name: t.name,
              status: t.status,
              category: t.category,
              language: t.language,
              body,
              variables: (body.match(/\{\{\d+\}\}/g) ?? []).length,
            };
          }),
          profile,
          profileError,
        };
      } catch (e) {
        return {
          ...w,
          phones: [],
          templates: [],
          profile: null,
          error: errorMessage(e),
        };
      }
    }),
  );
}

export async function sendTemplate(token: string, phoneNumberId: string, to: string, template: string, language: string) {
  return graph.post<{ messages?: { id: string }[] }>(`${phoneNumberId}/messages`, token, {
    messaging_product: "whatsapp",
    to,
    type: "template",
    template: JSON.stringify({
      name: template,
      language: { code: language },
    }),
  });
}
