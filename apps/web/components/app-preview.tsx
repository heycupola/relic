"use client";

import { Play, X } from "lucide-react";
import { useRef, useState } from "react";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { SITE_DOCS_URL } from "@/lib/site";
import { focusRing } from "@/lib/styles";

const demos: { name: MessageKey; src: string; label: MessageKey }[] = [
  { name: "home.overview", src: "/videos/demo.mp4", label: "home.overviewDemo" },
  { name: "home.editor", src: "/videos/editor-demo.mp4", label: "home.editorDemo" },
  { name: "home.sharing", src: "/videos/collaboration-demo.mp4", label: "home.sharingDemo" },
  { name: "home.features", src: "/videos/cicd-demo.mp4", label: "home.ciDemo" },
];

export function AppPreview() {
  const { t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const [active, setActive] = useState<(typeof demos)[number] | null>(null);
  const [failed, setFailed] = useState(false);

  const play = (demo: (typeof demos)[number]) => {
    setActive(demo);
    setFailed(false);
    if (!dialog.current?.open) dialog.current?.showModal();
  };

  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => play(demos[0]!)}
        className={`group inline-flex h-12 items-center justify-center gap-2.5 rounded-[0.625rem] bg-white/8 px-5 font-medium shadow-[inset_0_1px_0_rgb(255_255_255/0.1),inset_0_0_0_1px_rgb(255_255_255/0.08)] backdrop-blur-md transition-colors hover:bg-white/14 ${focusRing}`}
      >
        <Play
          className="size-3.5 fill-current transition-transform group-hover:scale-110"
          aria-hidden="true"
        />
        {t("home.watch")}
      </button>
      <dialog
        ref={dialog}
        aria-label={t("home.demos")}
        onClick={(event) => {
          if (event.target === event.currentTarget) dialog.current?.close();
        }}
        onClose={() => setActive(null)}
        className="panel m-auto w-[min(64rem,95vw)] overflow-hidden text-foreground backdrop:bg-[#07050d]/80 backdrop:backdrop-blur-sm"
      >
        <div className="flex items-center justify-between gap-1 px-1 sm:px-2">
          <div role="group" aria-label={t("home.chooseDemo")} className="flex text-xs sm:text-sm">
            {demos.map((demo) => (
              <button
                key={demo.src}
                type="button"
                aria-pressed={demo === active}
                onClick={() => play(demo)}
                className="h-12 border-b-2 border-transparent px-2 text-foreground/65 hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 aria-pressed:border-current aria-pressed:text-foreground sm:px-4"
              >
                {demo.src.includes("cicd") ? "CI/CD" : t(demo.name)}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => dialog.current?.close()}
            aria-label={t("home.closeDemo")}
            className={`grid size-11 place-items-center text-foreground/65 transition-colors hover:text-foreground ${focusRing}`}
          >
            <X className="size-5" aria-hidden="true" />
          </button>
        </div>
        {failed ? (
          <p role="alert" className="px-5 py-12 text-center">
            {t("home.demoError")}{" "}
            <a href={SITE_DOCS_URL} className="underline">
              {t("common.readDocs")}
            </a>
          </p>
        ) : (
          active && (
            <video
              key={active.src}
              src={active.src}
              aria-label={t(active.label)}
              autoPlay
              muted
              playsInline
              controls
              onError={() => setFailed(true)}
              className="aspect-video max-h-[75dvh] w-full bg-black"
            />
          )
        )}
      </dialog>
    </>
  );
}
