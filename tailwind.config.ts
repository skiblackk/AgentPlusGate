import type { Config } from 'tailwindcss';

export default {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        navy: {
          950: '#050B18',
          900: '#07101F',
          850: '#0A1729',
          800: '#0D1E36',
          700: '#122A48'
        },
        electric: { 400: '#3D8BFF', 500: '#1F6FEB', 600: '#1558C8' },
        cyan: { 300: '#66E4F5', 400: '#22D3EE', 500: '#06B6D4' }
      },
      fontFamily: {
        sans: ['var(--font-sans)', 'ui-sans-serif', 'system-ui', 'sans-serif']
      },
      boxShadow: {
        card: '0 1px 0 0 rgba(255,255,255,0.04) inset, 0 20px 40px -20px rgba(0,0,0,0.8)',
        glow: '0 0 0 1px rgba(34,211,238,0.25), 0 0 40px -10px rgba(34,211,238,0.45)'
      },
      keyframes: {
        'pulse-ring': {
          '0%': { transform: 'scale(0.9)', opacity: '0.7' },
          '70%': { transform: 'scale(1.6)', opacity: '0' },
          '100%': { transform: 'scale(1.6)', opacity: '0' }
        },
        'fade-up': {
          '0%': { opacity: '0', transform: 'translateY(10px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' }
        }
      },
      animation: {
        'pulse-ring': 'pulse-ring 2.4s cubic-bezier(0.2,0.6,0.4,1) infinite',
        'fade-up': 'fade-up 0.5s ease-out both'
      }
    }
  },
  plugins: []
} satisfies Config;
