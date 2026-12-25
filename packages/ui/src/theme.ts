/** Kept outside the client modules, because the layout of each app reads it on the server. */
export const THEME_KEY = 'aq-theme';
/** Sets the theme before the first paint, so that the page never flashes. */
export const themeScript = `(function(){try{var t=localStorage.getItem('${THEME_KEY}');if(!t||t==='system')t=matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';document.documentElement.dataset.theme=t}catch(e){}})()`;
