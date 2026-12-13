/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: 'class',
  content: [
    './src/**/*.{html,js,jsx,ts,tsx,vue}',
    './public/**/*.{html,js}',
    './pages/**/*.{html,js,jsx,ts,tsx}',
    './components/**/*.{html,js,jsx,ts,tsx}',
  ],
  theme: {
    extend: {
      colors: {
        netflix: {
          DEFAULT: '#E50914',
          hover: '#f40612',
          glow: 'rgba(229, 9, 20, 0.45)',
          dark: '#060405',
          card: 'rgba(20, 14, 18, 0.78)',
          'card-hover': 'rgba(30, 20, 26, 0.90)',
          solid: '#120e14',
        },
        cyber: {
          cyan: '#38bdf8',
          'cyan-dark': '#0284c7',
          'cyan-glow': 'rgba(56, 189, 248, 0.35)',
          green: '#10B981',
          'green-glow': 'rgba(16, 185, 129, 0.35)',
          purple: '#c084fc',
          'purple-glow': 'rgba(192, 132, 252, 0.3)',
          amber: '#f59e0b',
        },
      },
      fontFamily: {
        sans: ['Inter', 'Be Vietnam Pro', 'system-ui', 'sans-serif'],
        mono: ['JetBrains Mono', 'monospace'],
      },
      backdropBlur: {
        glass: '16px',
        modal: '20px',
      },
      boxShadow: {
        'netflix-glow': '0 4px 20px rgba(229, 9, 20, 0.45)',
        'cyan-glow': '0 4px 16px rgba(2, 132, 199, 0.35)',
        'glass-card': '0 15px 35px -5px rgba(0, 0, 0, 0.7)',
      },
    },
  },
  plugins: [],
};
