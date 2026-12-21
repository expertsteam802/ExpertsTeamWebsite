import { useMemo } from "react";
import { AlertTriangle, CheckCircle2, ShieldCheck } from "lucide-react";
import { scanProjectSecurity } from "@/lib/project-security-scan";

export function ProjectSecurityPanel({ files }: { files: Record<string, string> }) {
  const report = useMemo(() => scanProjectSecurity(files), [files]);
  const { critical, high, medium } = report.counts;

  return (
    <section className="rounded-xl border border-[#1E293B] bg-[#070B14] p-4" aria-labelledby="project-security-title">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2">
          <ShieldCheck size={16} className="text-[#60A5FA]" />
          <div>
            <h3 id="project-security-title" className="text-sm font-semibold text-[#E2E8F0]">Project security checks</h3>
            <p className="mt-1 text-[11px] text-[#94A3B8]">{report.scannedFiles} text files reviewed · offline source scan</p>
          </div>
        </div>
        {report.blocked
          ? <span className="rounded-full bg-rose-500/10 px-2 py-1 text-[10px] font-semibold text-rose-300">Publish blocked</span>
          : <span className="rounded-full bg-emerald-500/10 px-2 py-1 text-[10px] font-semibold text-emerald-300">No critical secrets found</span>}
      </div>
      <div className="mt-3 grid grid-cols-3 gap-2">
        <div className="rounded-lg border border-rose-500/20 bg-rose-500/[0.04] p-2"><p className="text-[9px] uppercase tracking-wide text-rose-300">Critical</p><p className="mt-1 text-lg font-semibold text-[#E2E8F0]">{critical}</p></div>
        <div className="rounded-lg border border-amber-500/20 bg-amber-500/[0.04] p-2"><p className="text-[9px] uppercase tracking-wide text-amber-300">High</p><p className="mt-1 text-lg font-semibold text-[#E2E8F0]">{high}</p></div>
        <div className="rounded-lg border border-[#334155] bg-[#0D1322] p-2"><p className="text-[9px] uppercase tracking-wide text-[#94A3B8]">Review</p><p className="mt-1 text-lg font-semibold text-[#E2E8F0]">{medium}</p></div>
      </div>
      {report.blocked ? (
        <div className="mt-3 flex items-start gap-2 rounded-lg border border-rose-500/20 bg-rose-500/[0.05] p-3 text-[11px] leading-5 text-rose-200">
          <AlertTriangle size={14} className="mt-0.5 shrink-0" />
          <div>{critical} critical issue(s) must be fixed before publishing. Remove environment files or hard-coded credentials; the scan never displays credential values.</div>
        </div>
      ) : (
        <p className="mt-3 flex items-center gap-2 text-[11px] leading-5 text-[#94A3B8]"><CheckCircle2 size={13} className="text-emerald-400" /> Critical-secret gate passed. Review remaining findings before release.</p>
      )}
      {report.findings.length > 0 && (
        <div className="mt-3 max-h-56 space-y-2 overflow-y-auto">
          {report.findings.slice(0, 20).map((item) => (
            <article key={item.id} className="rounded-lg border border-[#1E293B] bg-[#0D1322] p-2.5">
              <div className="flex items-center justify-between gap-2"><p className="text-[11px] font-semibold text-[#E2E8F0]">{item.title}</p><span className={item.severity === "critical" || item.severity === "high" ? "text-[9px] font-semibold uppercase text-rose-300" : "text-[9px] font-semibold uppercase text-amber-300"}>{item.severity}</span></div>
              <p className="mt-1 break-all font-mono text-[10px] text-[#93C5FD]">{item.file}:{item.line}</p>
              <p className="mt-1 text-[10px] leading-4 text-[#94A3B8]">{item.detail}</p>
              <p className="mt-1 text-[10px] leading-4 text-[#CBD5E1]">Fix: {item.recommendation}</p>
            </article>
          ))}
          {report.findings.length > 20 && <p className="text-[10px] text-[#94A3B8]">Showing 20 of {report.findings.length} findings.</p>}
        </div>
      )}
      <p className="mt-3 text-[9px] leading-4 text-[#64748B]">This is a fast source guardrail, not a dependency advisory service, penetration test, or guarantee of application security.</p>
    </section>
  );
}
