"use client";

import { Building2, MapPin } from "lucide-react";

import type { GeocodeResult } from "@/lib/address/geocoder";
import { cn } from "@/lib/utils";

export function candidateId(listId: string, index: number): string {
  return `${listId}-option-${index}`;
}

function candidateKey(item: GeocodeResult): string {
  return `${item.kind}-${item.name ?? ""}-${item.address}-${item.lat}-${item.lng}`;
}

type AddressCandidatesProps = {
  id: string;
  items: readonly GeocodeResult[];
  /** 키보드로 가리키는 후보. 없으면 -1 */
  activeIndex: number;
  onChoose: (item: GeocodeResult) => void;
  disabled?: boolean;
  className?: string;
};

/**
 * 주소·상호 검색 후보 목록 (기획서 S02). 주소는 도로명과 지번, 상호는 이름·분류·주소를 보여 주고
 * `주소`·`상호`로 구분한다. 입력칸이 combobox 로 이 목록을 가리킨다.
 */
export function AddressCandidates({ id, items, activeIndex, onChoose, disabled, className }: AddressCandidatesProps) {
  return (
    <ul
      id={id}
      role="listbox"
      aria-label="주소·상호 검색 후보"
      className={cn("divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card", className)}
    >
      {items.map((item, index) => {
        const place = item.kind === "place";
        const Icon = place ? Building2 : MapPin;
        return (
          <li
            key={candidateKey(item)}
            id={candidateId(id, index)}
            role="option"
            aria-selected={index === activeIndex}
            aria-disabled={disabled || undefined}
            // 입력칸의 포커스를 뺏지 않아 키보드가 내려가지 않게 한다
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              if (!disabled) onChoose(item);
            }}
            className={cn(
              "flex min-h-11 cursor-pointer items-start gap-2 px-4 py-2.5 text-left transition-colors hover:bg-primary-soft",
              index === activeIndex && "bg-primary-soft",
              disabled && "cursor-wait opacity-60",
            )}
          >
            <Icon className="mt-0.5 size-4 shrink-0 text-brand" aria-hidden="true" />
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1.5">
                <span className="shrink-0 rounded-md bg-muted px-1.5 text-xs font-bold text-ink-600">
                  {place ? "상호" : "주소"}
                </span>
                <span className="truncate text-sm font-bold text-foreground">{place ? item.name : item.address}</span>
              </span>
              {place ? (
                <span className="mt-0.5 block truncate text-xs text-ink-500">
                  {item.detail ? `${item.detail} · ` : ""}
                  {item.address}
                </span>
              ) : (
                item.detail && <span className="mt-0.5 block truncate text-xs text-ink-500">지번 {item.detail}</span>
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
