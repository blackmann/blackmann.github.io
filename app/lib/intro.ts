import { createContext } from "react";

/**
 * Whether the page being rendered may play its entry animations: true for
 * the page being read, unless it was pulled in (its card was already showing
 * it, settled). False in the cards. See <Reader> and <Home>.
 */
export const IntroContext = createContext(false);
