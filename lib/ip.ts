/** Best-effort client IP for rate limiting (behind Vercel/proxies the first x-forwarded-for entry). */
export const clientIp = (req: Request): string => req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
