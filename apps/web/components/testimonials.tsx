import { SectionWrapper } from "./section-wrapper";

// Placeholder content for the local demo. The home page renders this section only when
// RELIC_DEMO_TESTIMONIALS is "1". Before it goes live, replace POSTS with real posts and
// move the heading to the translation catalogs.
const POSTS = [
  "Bu bir örnek metindir. Gerçek tweet geldiğinde burada görünecek.",
  "Örnek tweet. Kısa bir yorum yaklaşık bu kadar yer kaplar.",
  "Bu alan daha uzun bir tweet için ayrıldı. Metnin birkaç satıra yayıldığında kartın nasıl göründüğünü anlamak için biraz uzun tutuldu. Gerçek bir kullanıcı yorumu değildir.",
  "Örnek metin. Buraya gerçek bir kullanıcının tweet'i, adı ve fotoğrafı gelecek.",
  "Bu kart da yer tutucudur. İki veya üç cümlelik bir tweet burada böyle görünür. İçerik sonradan değişecek.",
  "Örnek tweet metni.",
];

export function Testimonials() {
  return (
    <SectionWrapper label="Testimonials" id="testimonials">
      <div className="site-container flex flex-wrap items-center gap-x-4 gap-y-2 pt-12 pb-7 sm:pt-16">
        <h2 className="site-heading">Testimonials</h2>
        <span lang="tr" className="bg-electric-ink/10 px-2 py-1 font-mono text-xs text-ink">
          Örnek içerik
        </span>
      </div>
      <ul
        lang="tr"
        className="mx-auto w-full max-w-5xl gap-0 border-t border-border sm:columns-2 lg:columns-3"
      >
        {POSTS.map((text, index) => (
          <li
            key={text}
            className="break-inside-avoid border-b border-border px-5 py-6 sm:px-8 sm:shadow-[-1px_0_0_var(--border)]"
          >
            <figure>
              <figcaption className="flex items-center gap-3">
                <span
                  aria-hidden="true"
                  className="size-10 rounded-full border border-border bg-[radial-gradient(circle,var(--electric-ink)_1.1px,transparent_1.4px)] bg-[size:5px_5px] bg-center opacity-60"
                />
                <span className="text-sm font-medium">Örnek Kullanıcı {index + 1}</span>
              </figcaption>
              <blockquote className="mt-4 text-[0.9375rem] leading-relaxed text-pretty text-foreground/75">
                {text}
              </blockquote>
            </figure>
          </li>
        ))}
      </ul>
    </SectionWrapper>
  );
}
