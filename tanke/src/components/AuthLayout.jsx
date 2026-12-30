import { Link } from "react-router-dom";
import { useHiddenSiteFooter } from "../hooks/useHiddenSiteFooter";
import { useTheme } from "../hooks/useTheme";
import { BellIcon, ChartLineIcon, HeartFillIcon } from "../icons";
import { DarkToggle } from "./DarkToggle";

// Lo que se gana al registrarse, en los términos de la app y con un ejemplo de
// cada cosa. Los precios y las gasolineras son inventados.
const BENEFITS = [
  {
    icon: HeartFillIcon,
    title: "Guarda tus gasolineras",
    detail: "La del trabajo, hoy",
    value: "1,089 €",
  },
  {
    icon: BellIcon,
    title: "Avisos de precio",
    detail: "Por debajo de tu tope, 1,10\u00a0€",
    value: "−3 cént.",
    good: true,
  },
  {
    icon: ChartLineIcon,
    title: "Histórico de Canarias",
    detail: "Últimos 30 días",
    chart: true,
  },
];

// El corte y las tarjetas llevan la misma inclinación: 8° (0,14 = tan 8°).
const CUT =
  "[clip-path:polygon(0_0,100%_0,100%_calc(100%_-_min(14vw,7rem)),0_100%)] lg:[clip-path:polygon(0_0,100%_0,100%_100%,14dvh_100%)]";

function BenefitCard({ benefit }) {
  const Icon = benefit.icon;
  return (
    <li className="flex items-center gap-3.5 rounded-3xl bg-white p-4 xl:gap-4 xl:p-5 text-slate-900 shadow-[0_24px_48px_-20px_rgb(15_23_42/0.7)] dark:bg-slate-900 dark:text-white">
      <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-indigo-100 text-indigo-600 dark:bg-indigo-500/20 dark:text-indigo-300">
        <Icon className="h-5 w-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[17px] font-black tracking-tight">{benefit.title}</span>
        <span className="block text-sm font-medium text-slate-500 dark:text-slate-400">
          {benefit.detail}
        </span>
      </span>
      {benefit.chart ? (
        <svg viewBox="0 0 96 40" aria-hidden="true" className="h-10 w-24 shrink-0">
          <path
            d="M3 10l13 5 13-8 13 11 13-3 13 10 13-4 12 12"
            fill="none"
            stroke="#4f46e5"
            strokeWidth="4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="93" cy="33" r="3" fill="#16a34a" />
        </svg>
      ) : (
        <span
          className={`shrink-0 text-xl font-black tabular-nums tracking-tight ${
            benefit.good ? "text-green-700 dark:text-green-400" : ""
          }`}
        >
          {benefit.value}
        </span>
      )}
    </li>
  );
}

function Wordmark() {
  return (
    <Link
      to="/"
      className="inline-flex items-baseline text-2xl font-black tracking-tighter text-slate-900 dark:text-white"
    >
      Tanke<span className="text-indigo-600 dark:text-indigo-400">.</span>
    </Link>
  );
}

export function AuthLayout({ title, intro, children, footer }) {
  const [isDark, setIsDark] = useTheme();
  useHiddenSiteFooter();

  return (
    <div className="flex min-h-dvh flex-col bg-white font-sans text-slate-800 dark:bg-slate-950 dark:text-slate-100 lg:grid lg:grid-cols-[minmax(26rem,5fr)_7fr]">
      <aside
        className={`relative isolate h-40 shrink-0 overflow-hidden bg-slate-900 sm:h-64 lg:sticky lg:top-0 lg:order-2 lg:h-dvh ${CUT}`}
      >
        <picture className="contents">
          <source
            type="image/avif"
            srcSet="/hero-640.avif 640w, /hero-960.avif 960w, /hero-1440.avif 1440w"
            sizes="(min-width: 1024px) 85vw, 100vw"
          />
          <img
            src="/hero-960.webp"
            srcSet="/hero-640.webp 640w, /hero-960.webp 960w, /hero-1440.webp 1440w"
            sizes="(min-width: 1024px) 85vw, 100vw"
            alt=""
            aria-hidden="true"
            className="absolute inset-0 -z-10 h-full w-full object-cover object-[50%_62%] lg:object-[92%_50%]"
          />
        </picture>
        <div
          aria-hidden="true"
          className="absolute inset-0 -z-10 hidden bg-gradient-to-br from-indigo-950/10 via-indigo-950/20 to-indigo-950/70 lg:block"
        />

        {/* En móvil no caben: arriba queda solo la foto, y la entradilla ya cuenta para qué es la cuenta. */}
        <div className="hidden h-full flex-col items-end justify-center pr-[7%] lg:flex">
          <ul className="w-[min(27rem,76%)] -rotate-[8deg] space-y-4">
            {BENEFITS.map((benefit) => (
              <BenefitCard key={benefit.title} benefit={benefit} />
            ))}
          </ul>
        </div>
        <p className="absolute bottom-5 right-6 hidden text-xs font-medium text-white/80 lg:block">
          Precios oficiales del Ministerio para la Transición Ecológica.
        </p>
      </aside>

      <main className="flex flex-1 flex-col px-6 pb-8 pt-2 lg:py-8">
        <div className="mx-auto flex w-full max-w-[25rem] items-center justify-between gap-3">
          <Wordmark />
          <DarkToggle isDark={isDark} setIsDark={setIsDark} />
        </div>

        <div className="flex flex-1 items-center justify-center py-6">
          <div className="w-full max-w-[25rem] motion-safe:animate-[auth-rise_560ms_cubic-bezier(0.16,1,0.3,1)_both]">
            <h1 className="text-balance text-3xl font-black tracking-tight sm:text-4xl">{title}</h1>
            {intro && (
              <p className="mt-3 text-[15px] leading-relaxed text-slate-600 dark:text-slate-300">
                {intro}
              </p>
            )}
            <div className="mt-6">{children}</div>
            {footer && (
              <div className="mt-6 text-sm text-slate-600 dark:text-slate-300">{footer}</div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
