/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        display: ['"Chakra Petch"', '"PingFang SC"', '"Microsoft YaHei"', "sans-serif"],
        sans: ['"IBM Plex Sans"', '"PingFang SC"', '"Microsoft YaHei"', "sans-serif"],
        mono: ['"IBM Plex Mono"', "Menlo", "Monaco", "monospace"],
      },
      colors: {
        ink: {
          950: "rgb(var(--ink-950) / <alpha-value>)",
          900: "rgb(var(--ink-900) / <alpha-value>)",
          850: "rgb(var(--ink-850) / <alpha-value>)",
          800: "rgb(var(--ink-800) / <alpha-value>)",
          700: "rgb(var(--ink-700) / <alpha-value>)",
        },
        slate: {
          50: "rgb(var(--slate-50) / <alpha-value>)",
          100: "rgb(var(--slate-100) / <alpha-value>)",
          200: "rgb(var(--slate-200) / <alpha-value>)",
          300: "rgb(var(--slate-300) / <alpha-value>)",
          400: "rgb(var(--slate-400) / <alpha-value>)",
          500: "rgb(var(--slate-500) / <alpha-value>)",
          600: "rgb(var(--slate-600) / <alpha-value>)",
          700: "rgb(var(--slate-700) / <alpha-value>)",
          800: "rgb(var(--slate-800) / <alpha-value>)",
          900: "rgb(var(--slate-900) / <alpha-value>)",
          950: "rgb(var(--slate-950) / <alpha-value>)",
        },
        edge: "rgb(var(--edge) / <alpha-value>)",
        overlay: "rgb(var(--overlay) / <alpha-value>)",
        surface: "rgb(var(--surface) / <alpha-value>)",
        cyan: {
          DEFAULT: "rgb(var(--cyan-400) / <alpha-value>)",
          200: "rgb(var(--cyan-200) / <alpha-value>)",
          300: "rgb(var(--cyan-300) / <alpha-value>)",
          400: "rgb(var(--cyan-400) / <alpha-value>)",
          500: "rgb(var(--cyan-500) / <alpha-value>)",
        },
        acid: "rgb(var(--acid) / <alpha-value>)",
        violet: "rgb(var(--violet) / <alpha-value>)",
        rose: "rgb(var(--rose) / <alpha-value>)",
        amber: "rgb(var(--amber) / <alpha-value>)",
      },
      boxShadow: {
        glow: "var(--shadow-glow)",
        "glow-acid": "var(--shadow-glow-acid)",
      },
      keyframes: {
        rise: {
          "0%": { opacity: "0", transform: "translateY(14px)" },
          "100%": { opacity: "1", transform: "translateY(0)" },
        },
        pulseSoft: {
          "0%, 100%": { opacity: "0.45", transform: "scale(1)" },
          "50%": { opacity: "1", transform: "scale(1.35)" },
        },
        scan: {
          "0%": { transform: "translateY(-100%)" },
          "100%": { transform: "translateY(100vh)" },
        },
        shimmer: {
          "0%": { backgroundPosition: "200% 0" },
          "100%": { backgroundPosition: "-200% 0" },
        },
      },
      animation: {
        rise: "rise .55s cubic-bezier(.22,.8,.32,1) both",
        pulseSoft: "pulseSoft 2.4s ease-in-out infinite",
        scan: "scan 9s linear infinite",
        shimmer: "shimmer 2.2s linear infinite",
      },
    },
  },
  plugins: [],
};
