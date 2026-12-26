declare module '*.css';
declare module '*.webp' { const file: import('next/image').StaticImageData; export default file; }
