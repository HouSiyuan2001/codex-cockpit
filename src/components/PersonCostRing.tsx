import { useId } from "react";
import type { DailyPersonCosts } from "../lib/dailyPersonCosts";

export function PersonCostArcs({ data, progress, startOffset = 0, hatched = false }: {
  data: DailyPersonCosts; progress: number; startOffset?: number; hatched?: boolean;
}) {
  const patternId = useId();
  const filled = Number.isFinite(progress) ? Math.max(0, Math.min(100, progress)) : 0;
  let offset = startOffset;
  if (!data.people.length) return <circle className="person-cost-arc" style={{ stroke: "#929baa" }} cx="70" cy="70" r="53" pathLength="100" strokeDasharray={`${filled} ${100 - filled}`} />;
  return <>
    {hatched && <defs>
      {data.people.map((person, index) => (
        <pattern key={person.id} id={`${patternId}-${index}`} width="4.4" height="4.4"
          patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="4.4" height="4.4" fill="#fff" />
          <rect width="1.6" height="4.4" fill={person.color} />
        </pattern>
      ))}
    </defs>}
    {data.people.map((person, index) => {
      const length = filled * person.share;
      const start = offset;
      offset += length;
      return <circle key={person.id} className="person-cost-arc" data-person-id={person.id}
        style={{ stroke: hatched ? `url(#${patternId}-${index})` : person.color }}
        cx="70" cy="70" r="53" pathLength="100" strokeDasharray={`${length} ${100 - length}`} strokeDashoffset={-start} />;
    })}
  </>;
}

export function PersonCostBar({ data, progress, personalProgress, label, english }: {
  data: DailyPersonCosts; progress: number; personalProgress: number | null; label: string; english: boolean;
}) {
  const number = new Intl.NumberFormat(english ? "en-US" : "zh-CN", { maximumFractionDigits: 1 });
  const percent = (value: number) => `${number.format(value)}%`;
  const filled = Math.max(0, Math.min(progress, 100));
  const basis = english
    ? (data.partial ? "Known costs only" : "Cost estimate")
    : (data.partial ? "仅已知成本" : "按成本估算");
  const sharedLabel = english ? `Team daily usage: ${percent(progress)}` : `今日合计已用：${percent(progress)}`;
  const personalLabel = english ? "Personal daily usage / personal cap" : "个人今日已用 / 个人上限";
  return (
    <div className="person-cost-bar">
      <div className="person-cost-bar-heading" title={personalLabel}><span>{label}</span><strong>{personalProgress === null ? "—" : percent(personalProgress)}</strong></div>
      <div className="person-cost-bar-track" title={`${sharedLabel} · ${basis}`} role="img" aria-label={`${sharedLabel} · ${basis}`}>
        {data.people.map(person => (
          <span key={person.id} style={{ width: `${filled * person.share}%`, backgroundColor: person.color }} />
        ))}
      </div>
      <div className="person-cost-bar-labels" role="list" aria-label={basis}>
        {data.people.map(person => {
          const name = person.unassigned ? (english ? "Unassigned" : "未归属") : person.name;
          const contribution = percent(person.share * 100);
          return (
            <span key={person.id} role="listitem" title={`${name} ${contribution}`}>
              <i aria-hidden="true" style={{ backgroundColor: person.color }} />
              <span>{name}</span>
              <strong>{contribution}</strong>
            </span>
          );
        })}
      </div>
    </div>
  );
}

export function PersonCostLegend({ data, english }: { data: DailyPersonCosts; english: boolean }) {
  const percent = new Intl.NumberFormat(english ? "en-US" : "zh-CN", { maximumFractionDigits: 1 });
  return <div className="person-cost-legend" aria-label={english ? "Estimated cost allocation" : "按金额估算分摊"} title={english ? "Shares use today's known calendar-day model costs, not token counts or official per-user quota. Missing prices cannot be quantified; unassigned costs are gray. Cost and quota day boundaries may differ." : "按当日自然日的已知模型金额分摊，不按 Token 数，也不是官方个人额度。缺价部分无法量化；未归属金额用灰色。金额与额度的日界可能不同。"}>
    <small>{data.people.length ? (english ? "Cost-based estimate" : "按金额估算分摊") : (english ? "Waiting for cost data" : "等待金额数据")}{data.people.length && data.partial ? (english ? " · known costs only" : " · 仅已知金额") : ""}</small>
    <div>{data.people.map(person => <span key={person.id}>
      <i style={{ background: person.color }} aria-hidden="true" />
      <span>{person.unassigned ? (english ? "Unassigned" : "未归属") : person.name}</span>
      <strong>{percent.format(person.share * 100)}%</strong>
      <small>${person.cost.toFixed(2)}</small>
    </span>)}</div>
  </div>;
}

export function WeeklyPersonCostTooltip({ id, data, english }: { id: string; data: DailyPersonCosts; english: boolean }) {
  const percent = new Intl.NumberFormat(english ? "en-US" : "zh-CN", { style: "percent", maximumFractionDigits: 1 });
  return (
    <div id={id} role="tooltip" className="weekly-person-cost-tooltip">
      <ul>
        {data.people.map(person => <li key={person.id}>
          <i aria-hidden="true" style={{ backgroundColor: person.color }} />
          <span>{person.unassigned ? (english ? "Unassigned" : "未归属") : person.name}</span>
          <strong>{percent.format(person.share)}</strong>
        </li>)}
      </ul>
    </div>
  );
}
