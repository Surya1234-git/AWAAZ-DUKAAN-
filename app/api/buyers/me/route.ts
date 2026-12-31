import { buyerAuth, handle, json } from "@/lib/commerce/http";

export const GET = (req: Request) =>
  handle(async () => {
    const b = await buyerAuth(req);
    return json({ buyer: { id: b.id, name: b.name, phone: b.phone } });
  });
