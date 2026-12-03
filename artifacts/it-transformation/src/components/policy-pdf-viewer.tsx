import React, { useEffect, useRef, useState } from "react";
import { useAuth } from "@/contexts/auth-context";
import { useBrand } from "@/lib/brand";
import { cn } from "@/lib/utils";
import { Loader2, ShieldAlert, ZoomIn, ZoomOut, EyeOff, Download, Maximize2, Minimize2 } from "lucide-react";
import { Button } from "@/components/ui/button";

/* ITH-124 — read-only policy PDF viewer.
 *  - The PDF is drawn page by page onto <canvas> (pdf.js): no text layer (nothing to select or copy), no download / print
 *    buttons, right-click / drag / Ctrl+S / Ctrl+P / Ctrl+C blocked, hidden when printing.
 *  - Every page carries a tiled watermark with the viewer's name, email and the date / time.
 *  - The page is blurred when the window loses focus or Print Screen is pressed (screen-capture tools, switching apps).
 *  Browsers cannot fully stop a photo or a capture tool — the personal watermark makes any copy traceable to the viewer. */
let pdfjsP: Promise<any> | null = null;
function pdfjs() {
  return (pdfjsP ||= (async () => {
    const lib: any = await import("pdfjs-dist");
    const worker = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
    lib.GlobalWorkerOptions.workerSrc = worker;
    return lib;
  })());
}

export function PolicyPdfViewer({ src, height = "65vh" }: { src: string; height?: string }) {
  const { user } = useAuth(); const brand = useBrand();
  const box = useRef<HTMLDivElement>(null); const [err, setErr] = useState<string | null>(null); const [loading, setLoading] = useState(true);
  const [canDl, setCanDl] = useState(false); const [pages, setPages] = useState(0); const [scale, setScale] = useState(1.2); const [hidden, setHidden] = useState(false); const docRef = useRef<any>(null);

  // load
  useEffect(() => {
    let cancelled = false; setLoading(true); setErr(null);
    (async () => {
      try {
        const r = await fetch(src, { credentials: "include", cache: "no-store", headers: { "X-Policy-Viewer": "1" } });
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `Could not open the document (${r.status})`);
        setCanDl(r.headers.get("X-Can-Download") === "1");   // 2.27: Super Admin / Policy Owner only
        const data = new Uint8Array(await r.arrayBuffer());
        const lib = await pdfjs();
        const doc = await lib.getDocument({ data, isEvalSupported: false }).promise;
        if (cancelled) return; docRef.current = doc; setPages(doc.numPages);
      } catch (e: any) { if (!cancelled) setErr(e.message || String(e)); } finally { if (!cancelled) setLoading(false); }
    })();
    return () => { cancelled = true; docRef.current?.destroy?.(); docRef.current = null; };
  }, [src]);

  // draw pages + watermark
  useEffect(() => {
    const doc = docRef.current; const el = box.current; if (!doc || !el || !pages) return;
    let cancelled = false; el.innerHTML = ""; let logo: HTMLImageElement | null = null;
    const mark = `${brand.companyOrApp} · CONFIDENTIAL · ${user?.name || ""} · ${user?.email || ""} · ${new Date().toLocaleString("en-GB", { timeZone: "Asia/Kolkata" })}`;
    (async () => {
      if (brand.logoUrl) logo = await new Promise<HTMLImageElement | null>(ok => { const i = new Image(); i.crossOrigin = "anonymous"; i.onload = () => ok(i); i.onerror = () => ok(null); i.src = brand.logoUrl; setTimeout(() => ok(null), 3000); });
      for (let n = 1; n <= pages && !cancelled; n++) {
        const page = await doc.getPage(n); const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const vp = page.getViewport({ scale: scale * dpr });
        const c = document.createElement("canvas"); c.width = vp.width; c.height = vp.height;
        c.style.width = `${vp.width / dpr}px`; c.style.maxWidth = "100%"; c.style.height = "auto"; c.className = "block mx-auto mb-3 shadow-sm bg-white";
        c.setAttribute("draggable", "false"); c.dataset.page = String(n);
        el.appendChild(c);
        const ctx = c.getContext("2d")!;
        await page.render({ canvasContext: ctx, viewport: vp }).promise;
        // 2.26: company watermark — large company name (and logo when set) across the middle of every page
        ctx.save(); ctx.globalAlpha = 0.07; ctx.fillStyle = "#1f2937"; ctx.textAlign = "center";
        ctx.translate(vp.width / 2, vp.height / 2); ctx.rotate(-Math.PI / 6);
        const big = String(brand.companyOrApp || "").toUpperCase(); let fs = Math.round(64 * scale * dpr); ctx.font = `bold ${fs}px sans-serif`;
        while (ctx.measureText(big).width > vp.width * 1.05 && fs > 18) { fs -= 4; ctx.font = `bold ${fs}px sans-serif`; }
        ctx.fillText(big, 0, fs * 0.35); ctx.font = `bold ${Math.round(fs * 0.4)}px sans-serif`; ctx.fillText("CONFIDENTIAL — DO NOT COPY OR SHARE", 0, fs * 0.35 + fs * 0.7);
        ctx.restore();
        if (logo) { ctx.save(); ctx.globalAlpha = 0.08; const lw = vp.width * 0.35, lh = lw * (logo.height / logo.width || 1); ctx.drawImage(logo, (vp.width - lw) / 2, vp.height * 0.18, lw, lh); ctx.restore(); }
        // personal watermark burnt into the canvas pixels
        ctx.save(); ctx.globalAlpha = 0.13; ctx.fillStyle = "#1f2937"; ctx.font = `${Math.round(15 * scale * dpr)}px sans-serif`;
        ctx.translate(vp.width / 2, vp.height / 2); ctx.rotate(-Math.PI / 6);
        const w = ctx.measureText(mark).width + 80 * dpr;
        for (let y = -vp.height; y < vp.height; y += 110 * scale * dpr) for (let x = -vp.width * 1.2; x < vp.width * 1.2; x += w) ctx.fillText(mark, x, y);
        ctx.restore();
        ctx.save(); ctx.globalAlpha = 0.6; ctx.fillStyle = "#6b7280"; ctx.font = `${Math.round(10 * dpr)}px sans-serif`;
        ctx.fillText(`Page ${n} of ${pages} · ${mark}`, 12 * dpr, vp.height - 10 * dpr); ctx.restore();
      }
    })().catch(e => !cancelled && setErr(String(e?.message || e)));
    return () => { cancelled = true; };
  }, [pages, scale, user?.email, brand.companyOrApp, brand.logoUrl]);

  // 2.29 (ITH-223) full-screen reading: the viewer itself goes full screen (watermarks and protections stay); Esc or the button exits
  const root = useRef<HTMLDivElement>(null); const [full, setFull] = useState(false); const prevScale = useRef(1.2);
  useEffect(() => {
    const ch = () => { const on = document.fullscreenElement === root.current; setFull(on); if (!on) setScale(prevScale.current); };
    document.addEventListener("fullscreenchange", ch); return () => document.removeEventListener("fullscreenchange", ch);
  }, []);
  async function toggleFull() {
    if (document.fullscreenElement) { await document.exitFullscreen().catch(() => {}); return; }
    prevScale.current = scale;
    try { await root.current?.requestFullscreen({ navigationUI: "hide" } as any); setScale(s => Math.max(s, Math.min(2.2, +((window.screen.width - 120) / 820).toFixed(1)))); }
    catch { setFull(f => !f); }   // browsers without the Fullscreen API: fill the window instead
  }

  // screenshot / copy deterrents
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (k === "printscreen") { setHidden(true); try { navigator.clipboard?.writeText?.("Screenshots of policy documents are not allowed.")?.catch?.(() => {}); } catch { /* ignore */ } setTimeout(() => setHidden(false), 2500); }
      if ((e.ctrlKey || e.metaKey) && ["s", "p", "c", "a"].includes(k)) { e.preventDefault(); e.stopPropagation(); }
      if (e.metaKey && e.shiftKey && ["3", "4", "5", "s"].includes(k)) setHidden(true);   // macOS capture shortcuts
    };
    const blur = () => setHidden(true); const focus = () => setHidden(false);
    const vis = () => setHidden(document.visibilityState !== "visible");
    window.addEventListener("keydown", key, true); window.addEventListener("keyup", key, true); window.addEventListener("blur", blur); window.addEventListener("focus", focus); document.addEventListener("visibilitychange", vis);
    return () => { window.removeEventListener("keydown", key, true); window.removeEventListener("keyup", key, true); window.removeEventListener("blur", blur); window.removeEventListener("focus", focus); document.removeEventListener("visibilitychange", vis); };
  }, []);

  return (
    <div ref={root} className={cn("policy-pdf rounded-lg border bg-muted/40 relative select-none flex flex-col", full && "fixed inset-0 z-[200] rounded-none border-0 bg-muted")} style={{ userSelect: "none", WebkitUserSelect: "none" }}
      onContextMenu={e => e.preventDefault()} onDragStart={e => e.preventDefault()} onCopy={e => e.preventDefault()} data-testid="policy-pdf">
      <style>{"@media print { .policy-pdf { display: none !important; } }"}</style>
      <div className="flex items-center gap-2 px-3 py-1.5 border-b bg-background/80 text-xs shrink-0">
        <ShieldAlert className="w-3.5 h-3.5 text-amber-600" /><span className="text-muted-foreground min-w-0 truncate" title={`Read-only · watermarked with ${brand.companyOrApp} and your name · ${canDl ? "print and screenshots are not allowed · you can download (Super Admin / Policy Owner)" : "download, print and screenshots are not allowed"}`}>Read-only · watermarked · {canDl ? "no print / screenshots" : "no download, print or screenshots"}{pages ? ` · ${pages} page${pages > 1 ? "s" : ""}` : ""}</span>
        <div className="ml-auto flex gap-1">{canDl && <a href={`${src}${src.includes("?") ? "&" : "?"}download=1`} className="inline-flex items-center gap-1 rounded px-2 h-6 text-xs font-medium text-primary hover:bg-muted" title="Only the Super Admin and the Policy Owner role can download (recorded in the audit log)" data-testid="policy-pdf-download"><Download className="w-3.5 h-3.5" />Download PDF</a>}<Button size="icon" variant="ghost" className="h-6 w-6" onClick={() => setScale(s => Math.max(0.6, +(s - 0.2).toFixed(1)))} aria-label="Zoom out"><ZoomOut className="w-3.5 h-3.5" /></Button>
          <Button size="icon" variant="ghost" className="h-6 w-6" onClick={() => setScale(s => Math.min(2.4, +(s + 0.2).toFixed(1)))} aria-label="Zoom in"><ZoomIn className="w-3.5 h-3.5" /></Button>
          <Button size="sm" variant="ghost" className="h-6 px-2 gap-1 text-xs" onClick={toggleFull} title={full ? "Exit full screen (Esc)" : "Read in full screen"} data-testid="policy-pdf-full">{full ? <><Minimize2 className="w-3.5 h-3.5" />Exit full screen</> : <><Maximize2 className="w-3.5 h-3.5" />Full screen</>}</Button></div>
      </div>
      <div className="overflow-auto p-3 flex-1" style={{ height: full ? undefined : height }}>
        {loading && <div className="flex items-center gap-2 text-sm text-muted-foreground p-4"><Loader2 className="w-4 h-4 animate-spin" />Opening document…</div>}
        {err && <div className="text-sm text-red-600 p-4">{err}</div>}
        <div ref={box} className={hidden ? "blur-xl" : ""} style={{ transition: "filter .1s" }} />
      </div>
      {hidden && <div onClick={() => setHidden(false)} className="absolute inset-0 top-8 cursor-pointer flex flex-col items-center justify-center gap-2 bg-background/70 text-sm text-muted-foreground"><EyeOff className="w-6 h-6" />Document hidden while IT Hub is not in focus. Click here to continue reading.</div>}
    </div>
  );
}
