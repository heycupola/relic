import { cn } from "@repo/ui/lib/utils";
import { SectionHead } from "./section-head";
import { SectionWrapper } from "./section-wrapper";

// Placeholder content for the local demo. The home page renders this section only when
// RELIC_DEMO_TESTIMONIALS is "1". Before it goes live, replace POSTS with real posts and
// move the heading to the translation catalogs.
const POSTS = [
  "This is placeholder text. A real post will appear here once we have one to show.",
  "Placeholder post. A short comment takes up about this much room in the card.",
  "This card holds room for a longer post, so we can see how the text wraps over several lines.",
  "Placeholder text. The name, photo, and words of a real person will replace it.",
  "This card is a placeholder too. A post of two or three sentences looks like this. The words will change.",
  "Placeholder post. The layout stays the same when the real text arrives.",
];

export function Testimonials() {
  return (
    <SectionWrapper label="Testimonials" id="testimonials">
      <div lang="en-US" dir="ltr">
        <div className="site-container">
          <SectionHead title="Testimonials">
            <span className="bg-electric-ink/10 px-2.5 py-1.5 font-mono text-xs text-ink">
              Placeholder content
            </span>
          </SectionHead>
        </div>
        <ul className="mx-auto grid w-full max-w-5xl border-t border-border sm:grid-cols-2 lg:grid-cols-3">
          {POSTS.map((text, index) => (
            <li
              key={text}
              className={cn(
                "border-border px-5 py-7 sm:px-8",
                index > 0 && "max-sm:border-t",
                index > 1 && "sm:max-lg:border-t",
                index > 2 && "lg:border-t",
                index % 2 === 1 && "sm:max-lg:border-s",
                index % 3 !== 0 && "lg:border-s",
                // The first column lines up with the section heading.
                index % 3 === 0 && "lg:ps-12",
                index % 3 === 2 && "lg:pe-12",
              )}
            >
              <figure>
                <figcaption className="flex items-center gap-3">
                  <span
                    aria-hidden="true"
                    className="size-9 shrink-0 rounded-full border border-border bg-[radial-gradient(circle,var(--electric-ink)_1.1px,transparent_1.4px)] bg-[size:5px_5px] bg-center opacity-60"
                  />
                  <span className="text-sm font-medium">Example User {index + 1}</span>
                </figcaption>
                <blockquote className="mt-4 text-[0.9375rem] leading-relaxed text-pretty text-foreground/75">
                  {text}
                </blockquote>
              </figure>
            </li>
          ))}
        </ul>
      </div>
    </SectionWrapper>
  );
}
