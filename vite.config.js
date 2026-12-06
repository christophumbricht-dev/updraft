import { defineConfig, loadEnv } from "vite";

// Production builds get a strict Content Security Policy: scripts only from this site,
// network only to our Supabase project and Cloudflare R2 (photos and videos, signed one-time links).
function csp(env) {
  const sb = env.VITE_SUPABASE_URL ? new URL(env.VITE_SUPABASE_URL).origin : "";
  const r2 = "https://*.r2.cloudflarestorage.com";
  const policy = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob: ${r2}`,
    `media-src 'self' blob: ${r2}`,
    `connect-src 'self' ${sb} ${sb.replace(/^https:/, "wss:")} ${r2}`,
    "font-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join("; ");
  return {
    name: "kmu-csp",
    apply: "build",
    transformIndexHtml: () => [{ tag: "meta", attrs: { "http-equiv": "Content-Security-Policy", content: policy }, injectTo: "head-prepend" }],
  };
}

export default defineConfig(({ mode }) => ({
  base: "./",
  // mode "demo": the shareable demo (VITE_DEMO=1, no Supabase, no CSP meta: the host sets its own)
  plugins: mode === "demo" ? [] : [csp(loadEnv(mode, process.cwd(), "VITE_"))],
  ...(mode === "demo" ? { define: { "import.meta.env.VITE_DEMO": JSON.stringify("1"), "import.meta.env.VITE_SUPABASE_URL": "\"\"" }, build: { outDir: "dist-demo" } } : {}),
}));
