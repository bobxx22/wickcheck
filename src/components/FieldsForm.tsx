"use client";

import { useId } from "react";

import type { CardFields } from "@/lib/check/types";

type TextKey = Exclude<keyof CardFields, "side" | "marginMode" | "exitPriceLabel" | "positionStatus">;

interface TextSpec {
  key: TextKey;
  label: string;
  placeholder: string;
  mono?: boolean;
  numeric?: boolean;
}

const TRADE: TextSpec[] = [
  { key: "platform", label: "Exchange or app", placeholder: "As printed, or empty" },
  { key: "symbol", label: "Pair", placeholder: "e.g. SOLUSDT", mono: true },
  { key: "leverage", label: "Leverage", placeholder: "e.g. 25x", mono: true },
];
const PRICES: TextSpec[] = [
  { key: "entryPrice", label: "Entry price", placeholder: "e.g. 71.80", mono: true, numeric: true },
  { key: "exitPrice", label: "Exit or current price", placeholder: "e.g. 66.40", mono: true, numeric: true },
  { key: "liquidationPrice", label: "Liquidation price", placeholder: "Not printed", mono: true, numeric: true },
];
const RESULT: TextSpec[] = [
  { key: "pnlPercent", label: "PnL %", placeholder: "e.g. +150.42%", mono: true, numeric: true },
  { key: "pnlAmount", label: "PnL amount", placeholder: "Not printed", mono: true, numeric: true },
  { key: "pnlCurrency", label: "PnL currency", placeholder: "e.g. USDT", mono: true },
  { key: "margin", label: "Margin", placeholder: "Not printed", mono: true, numeric: true },
  { key: "positionSize", label: "Position size", placeholder: "Not printed", mono: true, numeric: true },
];
const TIME: TextSpec[] = [
  { key: "datetimeText", label: "Date on the card", placeholder: "e.g. 11-04 20:57", mono: true },
  { key: "timezoneText", label: "Time zone", placeholder: "e.g. UTC+3", mono: true },
];

interface Props {
  fields: CardFields;
  onChange: <K extends keyof CardFields>(key: K, value: CardFields[K]) => void;
}

/** Every field the card prints, as text, exactly as printed: the number of decimals matters. */
export function FieldsForm({ fields, onChange }: Props) {
  const formId = useId();
  const text = (spec: TextSpec) => (
    <div key={spec.key} className="min-w-0">
      <label htmlFor={`${formId}-${spec.key}`} className="mb-1 block font-mono text-[10.5px] uppercase text-muted">
        {spec.label}
      </label>
      <input
        id={`${formId}-${spec.key}`}
        type="text"
        inputMode={spec.numeric ? "decimal" : undefined}
        autoComplete="off"
        spellCheck={false}
        maxLength={64}
        placeholder={spec.placeholder}
        value={fields[spec.key] ?? ""}
        onChange={(e) => onChange(spec.key, e.target.value === "" ? null : e.target.value)}
        className={`field ${spec.mono ? "font-mono tabular-nums" : ""}`}
      />
    </div>
  );
  const choice = <K extends "side" | "marginMode" | "exitPriceLabel" | "positionStatus">(
    key: K,
    label: string,
    options: [NonNullable<CardFields[K]>, string][],
  ) => (
    <div key={key} className="min-w-0">
      <label htmlFor={`${formId}-${key}`} className="mb-1 block font-mono text-[10.5px] uppercase text-muted">
        {label}
      </label>
      <select id={`${formId}-${key}`} value={fields[key] ?? ""} onChange={(e) => onChange(key, (e.target.value || null) as CardFields[K])} className="field">
        <option value="">Not printed</option>
        {options.map(([value, text]) => (
          <option key={value} value={value}>
            {text}
          </option>
        ))}
      </select>
    </div>
  );

  return (
    <div className="space-y-4">
      <fieldset className="grid grid-cols-2 gap-2.5">
        <legend className="eyebrow mb-2">Trade</legend>
        {TRADE.slice(0, 2).map(text)}
        {choice("side", "Side", [
          ["long", "Long"],
          ["short", "Short"],
        ])}
        {text(TRADE[2]!)}
        {choice("marginMode", "Margin mode", [
          ["isolated", "Isolated"],
          ["cross", "Cross"],
        ])}
        {choice("positionStatus", "Position", [
          ["open", "Open"],
          ["closed", "Closed"],
        ])}
      </fieldset>
      <fieldset className="grid grid-cols-2 gap-2.5">
        <legend className="eyebrow mb-2">Prices</legend>
        {text(PRICES[0]!)}
        {text(PRICES[1]!)}
        {choice("exitPriceLabel", "That price is the", [
          ["mark", "Mark price"],
          ["last", "Last price"],
          ["current", "Current price"],
          ["close", "Close price"],
          ["index", "Index price"],
          ["other", "Other"],
        ])}
        {text(PRICES[2]!)}
      </fieldset>
      <fieldset className="grid grid-cols-2 gap-2.5">
        <legend className="eyebrow mb-2">Result</legend>
        {RESULT.map(text)}
      </fieldset>
      <fieldset className="grid grid-cols-2 gap-2.5">
        <legend className="eyebrow mb-2">Time printed on the card</legend>
        {TIME.map(text)}
      </fieldset>
    </div>
  );
}
