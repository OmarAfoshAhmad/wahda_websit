/** Shared screen/print branding; a white backing keeps both original logos legible in dark mode. */
export function ReportBrand() {
  return <div dir="ltr" className="movement-report-brand" style={{ display: "inline-flex", alignItems: "center", gap: 10, padding: "4px 8px", borderRadius: 6, backgroundColor: "#fff", color: "#0f172a", flexShrink: 0 }}>
    <div style={{ textAlign: "center", maxWidth: 115 }}>
      <strong dir="rtl" style={{ display: "block", fontSize: 14 }}>شركة الواحة</strong>
      <strong style={{ display: "block", fontSize: 11 }}>Waha Health Care</strong>
    </div>
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img src="/logo.png" alt="شعار الواحة للرعاية الصحية" width={44} height={44} style={{ width: 44, height: 44, objectFit: "contain" }} />
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img src="/waad-logo.png" alt="شعار وعد" width={70} height={44} style={{ width: 70, height: 44, objectFit: "contain" }} />
  </div>;
}
