/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        night: '#0a0a0a',
        coal: '#141414',
        card: '#191919',
        gold: {
          DEFAULT: '#d4af37',
          light: '#e8c96a',
          dark: '#a8862a',
        },
      },
      fontFamily: {
        sans: ['Tajawal', 'system-ui', 'sans-serif'],
      },
      boxShadow: {
        gold: '0 0 30px rgba(212, 175, 55, 0.12)',
        'gold-lg': '0 0 60px rgba(212, 175, 55, 0.18)',
        'card-up': '0 20px 50px -20px rgba(0, 0, 0, 0.7), 0 0 40px rgba(212, 175, 55, 0.08)',
      },
      keyframes: {
        float: {
          '0%, 100%': { transform: 'translateY(0)' },
          '50%': { transform: 'translateY(-12px)' },
        },
        'pulse-soft': {
          '0%, 100%': { opacity: '0.5' },
          '50%': { opacity: '1' },
        },
        shimmer: {
          '0%': { backgroundPosition: '200% 0' },
          '100%': { backgroundPosition: '-200% 0' },
        },
        beam: {
          '0%, 100%': { opacity: '0.25', transform: 'translateX(0) skewX(-12deg)' },
          '50%': { opacity: '0.6', transform: 'translateX(30px) skewX(-12deg)' },
        },
        // Ticker content is rendered twice and the page is RTL, so the track
        // is anchored to the RIGHT edge and overflows to the left. Moving it
        // +50% (one copy's width) to the right slides the duplicate copy into
        // view and lands exactly on the start — a seamless loop. (-50% would
        // walk the whole track off-screen and leave a blank trail; that only
        // works on LTR pages.)
        marquee: {
          '0%': { transform: 'translateX(0)' },
          '100%': { transform: 'translateX(50%)' },
        },
        // LTR twin of `marquee`: on an English (LTR) page the track anchors
        // to the LEFT edge and overflows right, so the seamless loop moves
        // -50%. index.css swaps animation-name under [dir="ltr"].
        'marquee-ltr': {
          '0%': { transform: 'translateX(0)' },
          '100%': { transform: 'translateX(-50%)' },
        },
        // Autoplay progress fill inside the hero's active dot
        'dot-fill': {
          '0%': { width: '0%' },
          '100%': { width: '100%' },
        },
        // Short fade+rise used when the explorer tab content swaps
        'fade-in': {
          '0%': { opacity: '0', transform: 'translateY(6px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
      },
      animation: {
        float: 'float 6s ease-in-out infinite',
        'float-slow': 'float 9s ease-in-out infinite',
        'pulse-soft': 'pulse-soft 4s ease-in-out infinite',
        shimmer: 'shimmer 6s linear infinite',
        beam: 'beam 8s ease-in-out infinite',
        marquee: 'marquee 40s linear infinite',
        'dot-fill': 'dot-fill 5s linear forwards',
        'fade-in': 'fade-in 300ms ease both',
      },
    },
  },
  plugins: [],
};
