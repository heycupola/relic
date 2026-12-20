import Image from "next/image";
import styles from "./lock-art.module.css";

export function LockArt() {
  return (
    <div className={styles.art} aria-hidden="true">
      <svg
        viewBox="0 0 460 420"
        className="absolute inset-0 size-full fill-current font-mono text-ink"
      >
        <g className={styles.cipher}>
          <text x="94" y="110">
            0
          </text>
          <text x="348" y="76">
            *
          </text>
          <text x="398" y="224">
            1
          </text>
          <text x="42" y="258">
            *
          </text>
          <text x="75" y="324">
            #
          </text>
          <path d="M60 180h4v4h-4zM392 136h3v3h-3zM328 380h3v3h-3zM145 54h3v3h-3z" />
        </g>
        <g className={styles.cipher}>
          <text x="126" y="166">
            1
          </text>
          <text x="32" y="146">
            +
          </text>
          <text x="373" y="301">
            *
          </text>
          <text x="352" y="156">
            0
          </text>
          <text x="94" y="364">
            +
          </text>
          <path d="M84 230h3v3h-3zM298 43h3v3h-3zM415 182h4v4h-4zM392 341h3v3h-3z" />
        </g>
      </svg>
      <Image
        alt=""
        src="/relic-lock.webp"
        width={900}
        height={1080}
        unoptimized
        priority
        draggable={false}
        className={styles.lock}
      />
    </div>
  );
}
