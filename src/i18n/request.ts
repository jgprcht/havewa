import { getRequestConfig } from "next-intl/server";
import { routing } from "./routing";

export default getRequestConfig(async ({ requestLocale }) => {
  let locale = await requestLocale;
  if (!locale || !routing.locales.includes(locale as (typeof routing.locales)[number])) {
    locale = routing.defaultLocale;
  }
  // Eigene Texte liegen getrennt, damit Aktualisierungen des Originals nicht kollidieren
  const own = await import(`../../messages/own/${locale}.json`).catch(() => import("../../messages/own/en.json"));
  return {
    locale,
    messages: { ...(await import(`../../messages/${locale}.json`)).default, ...own.default },
  };
});
