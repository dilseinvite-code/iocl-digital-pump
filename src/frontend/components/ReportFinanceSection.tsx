import React from 'react';
import { financeMetrics, financeReportNote, type ReportFinance } from '../../shared/reportFinance';
export const reportMoney = (paise: number | null | undefined) => paise == null ? 'Not recorded' : (paise/100).toLocaleString('en-IN',{style:'currency',currency:'INR',minimumFractionDigits:2,maximumFractionDigits:2});
export function ReportFinanceSection({finance,unavailable=false}:{finance?:ReportFinance|null;unavailable?:boolean}) {
  return <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3" aria-label="Financial reconciliation summary">
    <h2 className="text-base font-semibold text-[#17365D]">Financial reconciliation</h2>
    {!finance ? <p className="text-sm text-slate-600">{unavailable?'Finance data unavailable. Refresh the report to retry.':'No finance data available for this report.'}</p> : <>
      <p className="text-xs text-slate-600">{finance.completedShifts}/{finance.expectedShifts} shifts reconciled · {finance.completeDays}/{finance.days.length} business dates fully covered</p>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        {financeMetrics.filter(([key])=>['salesPaise','collectionPaise','variancePaise'].includes(key)).map(([key,label])=><div className="rounded-lg border border-slate-200 bg-slate-50 p-3" key={key}><div className="text-xs text-slate-600">{label}</div><strong className="text-lg text-[#17365D] tabular-nums">{reportMoney(finance.amounts?.[key])}</strong></div>)}
      </div>
      <dl className="grid grid-cols-2 md:grid-cols-3 gap-3 text-sm">{financeMetrics.filter(([key])=>!['salesPaise','collectionPaise','variancePaise'].includes(key)).map(([key,label])=><div key={key}><dt className="text-slate-600">{label}</dt><dd className="font-semibold tabular-nums text-[#17365D]">{reportMoney(finance.amounts?.[key])}</dd></div>)}</dl>
      {finance.days.length>1&&<details><summary className="cursor-pointer font-medium text-[#17365D] text-sm">Date-wise finance breakdown</summary><div className="overflow-x-auto mt-2" role="region" aria-label="Date-wise finance" tabIndex={0}><table className="w-full text-xs whitespace-nowrap"><thead><tr className="bg-slate-100 text-slate-600"><th className="text-left p-2">Date</th><th className="p-2">Reconciled shifts</th>{financeMetrics.map(([key,label])=><th key={key} className="text-right p-2">{label}</th>)}</tr></thead><tbody>{finance.days.map(d=><tr key={d.businessDate} className="border-b border-slate-100"><td className="p-2">{d.businessDate}</td><td className="p-2 text-center">{d.completedShifts}/{d.expectedShifts}</td>{financeMetrics.map(([key])=><td key={key} className="p-2 text-right tabular-nums">{reportMoney(d.amounts?.[key])}</td>)}</tr>)}</tbody></table></div></details>}
      <p className="text-xs text-slate-600">{financeReportNote}</p>
    </>}
  </section>;
}
