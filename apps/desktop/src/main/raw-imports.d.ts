interface ImportMeta {
  readonly env: { readonly MAIN_VITE_LOCKIN_PROFILE?: string };
}

declare module "*.lua?raw" {
  const content: string;
  export default content;
}
