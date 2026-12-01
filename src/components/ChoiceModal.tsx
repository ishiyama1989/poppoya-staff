import { useState } from "react";
import type { CafeMenuItem } from "../types";
import { choiceSteps, plainName, type Choice, type Temperature } from "../lib/cafeMenu";
import EditModal from "./EditModal";

// 商品の種類や HOT / ICE を順番に選ぶポップアップ（レジと日報の手入力で使う）
export default function ChoiceModal({
  item,
  menu,
  onClose,
  onDone,
}: {
  item: CafeMenuItem;
  menu: CafeMenuItem[];
  onClose: () => void;
  onDone: (choice: Choice) => void;
}) {
  const [picks, setPicks] = useState<string[]>([]);
  const steps = choiceSteps(item, menu);
  const step = steps[picks.length];
  if (!step) return null;

  function pick(value: string) {
    const next = [...picks, value];
    if (next.length < steps.length) return setPicks(next);
    const choice: Choice = { id: item.id, parts: {} };
    steps.forEach((s, n) => {
      if (s.isTemperature) choice.temp = next[n] as Temperature;
      else if (s.componentId) (choice.parts![s.componentId] ??= []).push(next[n]);
      else choice.variant = next[n];
    });
    onDone(choice);
  }

  return (
    <EditModal title={plainName(item.name)} onClose={onClose}>
      <p style={{ marginTop: 0, fontWeight: 700 }}>
        {step.isTemperature ? "HOT か ICE を選んでください" : `${step.title} の種類を選んでください`}
        {steps.length > 1 && (
          <span className="muted small">
            {" "}
            （{picks.length + 1} / {steps.length}）
          </span>
        )}
      </p>
      <div className={step.isTemperature ? "temp-choice" : "variant-choice"}>
        {step.options.map((o) => (
          <button
            key={o}
            type="button"
            className={step.isTemperature ? o.toLowerCase() : ""}
            onClick={() => pick(o)}
          >
            {o}
          </button>
        ))}
      </div>
      {picks.length > 0 && (
        <button type="button" className="ghost full" onClick={() => setPicks(picks.slice(0, -1))}>
          ‹ 前の選択に戻る
        </button>
      )}
    </EditModal>
  );
}
