import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
    "./lib/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        border: "hsl(var(--border))",
        input: "hsl(var(--input))",
        ring: "hsl(var(--ring))",
        background: "hsl(var(--background))",
        foreground: "hsl(var(--foreground))",
        surface: "hsl(var(--secondary))",
        primary: {
          DEFAULT: "hsl(var(--primary))",
          hover: "hsl(var(--primary-hover))",
          foreground: "hsl(var(--primary-foreground))",
          light: "hsl(var(--accent))",
        },
        secondary: {
          DEFAULT: "hsl(var(--secondary))",
          foreground: "hsl(var(--secondary-foreground))",
        },
        muted: {
          DEFAULT: "hsl(var(--muted))",
          foreground: "hsl(var(--muted-foreground))",
        },
        accent: {
          DEFAULT: "hsl(var(--accent))",
          foreground: "hsl(var(--accent-foreground))",
          border: "hsl(var(--accent-border))",
          amber: "#C97A16",
          amberSoft: "#FFF9EE",
          amberBorder: "#F5D7A4",
        },
        destructive: {
          DEFAULT: "hsl(var(--destructive))",
          foreground: "hsl(var(--destructive-foreground))",
        },
        card: {
          DEFAULT: "hsl(var(--card))",
          foreground: "hsl(var(--card-foreground))",
        },
        popover: {
          DEFAULT: "hsl(var(--popover))",
          foreground: "hsl(var(--popover-foreground))",
        },
        stage: {
          DEFAULT: "hsl(var(--stage))",
          border: "hsl(var(--stage-border))",
          accent: "hsl(var(--stage-accent))",
        },
        success: {
          DEFAULT: "hsl(var(--success))",
          light: "#ECFDF5",
        },
        warning: {
          DEFAULT: "hsl(var(--warning))",
          light: "#FFFBEB",
        },
        danger: {
          DEFAULT: "hsl(var(--destructive))",
          light: "#FEF2F2",
        },
      },
      fontFamily: {
        sans: [
          '"SF Pro Display"',
          '"SF Pro Text"',
          '"PingFang SC"',
          '"Hiragino Sans GB"',
          '"Microsoft YaHei"',
          "-apple-system",
          "BlinkMacSystemFont",
          '"Segoe UI"',
          "Roboto",
          "sans-serif",
        ],
      },
      borderRadius: {
        card: "18px",
        lg: "var(--radius)",
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 4px)",
      },
      boxShadow: {
        card: "0 1px 3px 0 rgba(21, 21, 20, 0.04), 0 1px 2px -1px rgba(21, 21, 20, 0.03)",
        "card-hover":
          "0 8px 24px -8px rgba(21, 21, 20, 0.08), 0 2px 6px -2px rgba(21, 21, 20, 0.04)",
        "warm-glow": "0 8px 28px -10px rgba(184, 90, 43, 0.24)",
      },
    },
  },
  plugins: [],
};
export default config;
