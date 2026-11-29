/** @type {import('tailwindcss').Config} */
const token = name => `rgb(var(--${name}) / <alpha-value>)`;

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      // Theme tokens: values live in src/index.css (:root = light, .dark = dark)
      colors: {
        bg: token('bg'),
        card: token('card'),
        card2: token('card2'),
        line: token('line'),
        line2: token('line2'),
        ink: token('ink'),
        ink2: token('ink2'),
        muted: token('muted'),
        faint: token('faint'),
        accent: token('accent'),
        'accent-ink': token('accent-ink'),
        'accent-text': token('accent-text'),
        pos: token('pos'),
        neg: token('neg'),
        warn: token('warn'),
        info: token('info')
      },
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'Noto Sans', 'sans-serif']
      }
    }
  },
  plugins: []
};
