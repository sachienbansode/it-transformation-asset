/** 2.26 (ITH-216) — "PDF" button: saves a screen section as an A4 PDF with the company, who exported it and the date / time (IST). */
import React, { useState } from "react";
import { Button } from "@/components/ui/button";
import { FileDown, Loader2 } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/auth-context";
import { useBrand } from "@/lib/brand";
import { exportElementPdf } from "@/lib/export-pdf";

const fileStamp = () => { const d = new Date(Date.now() + 330 * 60_000).toISOString(); return `${d.slice(0, 10)}_${d.slice(11, 13)}${d.slice(14, 16)}`; };
export const pdfName = (s: string) => `${s.replace(/[^\w.-]+/g, "_").replace(/_+/g, "_").replace(/^_|_$/g, "").slice(0, 80) || "export"}_${fileStamp()}.pdf`;

export function PdfButton({ target, name, title, subtitle, label = "PDF", size = "sm", variant = "outline", className, wait = 300 }: {
  target: React.RefObject<HTMLElement | null>; name: string; title: string; subtitle?: string; label?: string;
  size?: "sm" | "default" | "icon"; variant?: "outline" | "ghost" | "default"; className?: string; wait?: number;
}) {
  const { toast } = useToast(); const { user } = useAuth(); const brand = useBrand(); const [busy, setBusy] = useState(false);
  async function go() {
    if (!target.current) return; setBusy(true);
    try {
      target.current.setAttribute("data-pdfing", "");   // single column, A4-friendly width while the PDF is made
      await new Promise(r => setTimeout(r, wait));
      const at = new Date().toLocaleString("en-GB", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
      await exportElementPdf(target.current, { fileName: pdfName(name), title, subtitle: [subtitle, `As on ${at} IST`].filter(Boolean).join(" · "), footer: `${brand.companyOrApp} · exported by ${user?.name || ""}` });
    } catch (e: any) { toast({ title: "PDF failed", description: e.message, variant: "destructive" }); } finally { target.current?.removeAttribute("data-pdfing"); setBusy(false); }
  }
  return <Button type="button" size={size} variant={variant} className={className} onClick={go} disabled={busy} data-no-pdf="1" data-testid="pdf-export" title="Save as PDF (with date and time)">
    {busy ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <FileDown className="w-4 h-4 mr-1" />}{label}</Button>;
}
