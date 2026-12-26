"use client";

import { Check, ChevronDown } from "lucide-react";
import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { useI18n } from "@/lib/i18n";
import {
  LOCALE_AUTO,
  LOCALE_NATIVE_NAMES,
  TRANSLATED_LOCALES,
  type Locale,
} from "@/lib/i18n/locales";
import { focusRing } from "@/lib/styles";

const OPTIONS = [
  { value: LOCALE_AUTO, labelKey: "automatic" as const },
  ...TRANSLATED_LOCALES.map((locale) => ({ value: locale, labelKey: null })),
];

export function LanguageSwitcher() {
  const { t, preference, setPreference } = useI18n();
  const listId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const optionRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const [open, setOpen] = useState(false);
  const selectedIndex = Math.max(
    0,
    OPTIONS.findIndex((option) => option.value === preference),
  );
  const [activeIndex, setActiveIndex] = useState(selectedIndex);

  const selectedLabel =
    preference === LOCALE_AUTO ? t("common.automatic") : LOCALE_NATIVE_NAMES[preference];

  useEffect(() => {
    if (!open) return;
    setActiveIndex(selectedIndex);
    optionRefs.current[selectedIndex]?.focus();

    const closeOnPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", closeOnPointerDown);
    return () => document.removeEventListener("pointerdown", closeOnPointerDown);
  }, [open, selectedIndex]);

  const close = (restoreFocus = true) => {
    setOpen(false);
    if (restoreFocus) buttonRef.current?.focus();
  };

  const choose = (value: string) => {
    void setPreference(value === LOCALE_AUTO ? LOCALE_AUTO : (value as Locale));
    close();
  };

  const moveActive = (index: number) => {
    const next = (index + OPTIONS.length) % OPTIONS.length;
    setActiveIndex(next);
    optionRefs.current[next]?.focus();
  };

  const handleButtonKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (
      event.key === "ArrowDown" ||
      event.key === "ArrowUp" ||
      event.key === "Enter" ||
      event.key === " "
    ) {
      event.preventDefault();
      setOpen(true);
    }
  };

  const handleListKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const keyActions: Record<string, () => void> = {
      ArrowDown: () => moveActive(activeIndex + 1),
      ArrowUp: () => moveActive(activeIndex - 1),
      Home: () => moveActive(0),
      End: () => moveActive(OPTIONS.length - 1),
      Escape: () => close(),
      Tab: () => close(false),
    };
    const action = keyActions[event.key];
    if (!action) return;
    if (event.key !== "Tab") event.preventDefault();
    action();
  };

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        // The name starts with what the button is for and ends with the words it shows.
        aria-label={`${t("common.language")}: ${selectedLabel}`}
        onClick={() => setOpen((current) => !current)}
        onKeyDown={handleButtonKeyDown}
        className={`inline-flex min-h-11 items-center gap-1.5 text-[13px] text-foreground/65 transition-colors hover:text-foreground ${focusRing}`}
      >
        {selectedLabel}
        <ChevronDown
          className={`size-3.5 shrink-0 transition-transform ${open ? "rotate-180" : ""}`}
          aria-hidden="true"
        />
      </button>
      {open && (
        <div
          id={listId}
          role="listbox"
          aria-label={t("common.language")}
          aria-activedescendant={`${listId}-${OPTIONS[activeIndex]?.value}`}
          onKeyDown={handleListKeyDown}
          className="absolute start-0 bottom-full z-50 mb-1 max-h-72 min-w-[12.5rem] overflow-y-auto border border-border bg-background py-1 sm:start-auto sm:end-0"
        >
          {OPTIONS.map((option, index) => {
            const selected = option.value === preference;
            const label =
              option.labelKey === "automatic"
                ? t("common.automatic")
                : LOCALE_NATIVE_NAMES[option.value as Locale];
            return (
              <button
                key={option.value}
                ref={(element) => {
                  optionRefs.current[index] = element;
                }}
                id={`${listId}-${option.value}`}
                type="button"
                role="option"
                aria-selected={selected}
                tabIndex={index === activeIndex ? 0 : -1}
                onClick={() => choose(option.value)}
                onFocus={() => setActiveIndex(index)}
                className={`flex w-full items-center justify-between gap-4 px-3 py-2 text-start text-sm transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:bg-muted/60 focus-visible:text-foreground focus-visible:outline-none ${
                  selected ? "text-foreground" : "text-foreground/70"
                }`}
              >
                <span>{label}</span>
                {selected && <Check className="size-3.5 shrink-0" aria-hidden="true" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
