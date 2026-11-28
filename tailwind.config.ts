import type { Config } from 'tailwindcss';

export default {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: { DEFAULT: '#145b70', dark: '#0f4555', light: '#e6f1f4' },
      },
    },
  },
  plugins: [],
} satisfies Config;
