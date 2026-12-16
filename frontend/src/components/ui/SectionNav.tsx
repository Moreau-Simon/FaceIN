import { useEffect, useRef, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { sectionUrl } from "../../app/sections";

type SectionNavItem = { id: string; label: string };

/**
 * Sommaire collant sous l'en-tête : il suit la section lue (pastille glissante)
 * et mène à chaque section par son adresse (/page/section), avec le défilement doux du site.
 */
export function SectionNav({ items, label }: { items: SectionNavItem[]; label: string }) {
  const [active, setActive] = useState(items[0]?.id);
  const innerRef = useRef<HTMLDivElement>(null);
  const reduce = useReducedMotion();

  useEffect(() => {
    let frame = 0;
    // La section lue est la dernière dont le haut a franchi le tiers supérieur de l'écran.
    // Calcul sur les positions à chaque défilement : il ne dépend pas de l'ordre des évènements d'un saut d'ancre.
    const update = () => {
      frame = 0;
      const line = window.innerHeight * 0.3;
      const atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
      let current = items[0]?.id;
      for (const item of items) {
        const section = document.getElementById(item.id);
        if (section && section.getBoundingClientRect().top <= line) current = item.id;
      }
      setActive(atBottom ? items[items.length - 1]?.id : current);
    };
    const schedule = () => { if (!frame) frame = window.requestAnimationFrame(update); };
    update();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      window.cancelAnimationFrame(frame);
    };
  }, [items]);

  // Sur petit écran, le sommaire défile horizontalement : le lien actif reste dans la bande.
  useEffect(() => {
    const inner = innerRef.current;
    const link = inner?.querySelector<HTMLElement>("a[aria-current]");
    if (!inner || !link) return;
    const margin = 16;
    const start = link.offsetLeft - margin;
    const end = link.offsetLeft + link.offsetWidth + margin - inner.clientWidth;
    const target = inner.scrollLeft > start ? start : inner.scrollLeft < end ? end : null;
    if (target !== null) inner.scrollTo({ left: Math.max(0, target), behavior: reduce ? "auto" : "smooth" });
  }, [active, reduce]);

  return (
    <nav className="section-nav" aria-label={label}>
      <div className="container section-nav__inner" ref={innerRef}>
        {items.map((item) => (
          <a key={item.id} href={sectionUrl(item.id)} aria-current={active === item.id ? "location" : undefined}>
            {active === item.id && <motion.span layoutId={`section-nav-${label}`} className="section-nav__pill" transition={{ type: "spring", stiffness: 420, damping: 36 }} />}
            <span>{item.label}</span>
          </a>
        ))}
      </div>
    </nav>
  );
}
