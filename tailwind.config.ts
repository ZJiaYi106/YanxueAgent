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
        primary: {
          DEFAULT: "#151514",
          hover: "#2B2B29",
          light: "#F5F5F3",
        },
        accent: {
          amber: "#C97A16",
          amberSoft: "#FFF9EE",
          amberBorder: "#F5D7A4",
        },
        success: {
          DEFAULT: "#10B981",
          light: "#ECFDF5",
        },
        warning: {
          DEFAULT: "#D97706",
          light: "#FFFBEB",
        },
        danger: {
          DEFAULT: "#EF4444",
          light: "#FEF2F2",
        },
        surface: "#F7F7F5",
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
      },
      boxShadow: {
        card: "0 1px 3px 0 rgba(21, 21, 20, 0.04), 0 1px 2px -1px rgba(21, 21, 20, 0.03)",
        "card-hover":
          "0 8px 24px -8px rgba(21, 21, 20, 0.08), 0 2px 6px -2px rgba(21, 21, 20, 0.04)",
      },
    },
  },
  plugins: [],
};
export default config;
