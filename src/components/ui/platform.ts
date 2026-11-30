// The few places where iPhone looks different (Cupertino). The variants live in
// the shared components, so no screen is written twice and Android stays as it was.
import { Platform } from "react-native";

export const IOS = Platform.OS === "ios";

/** iPhone uses its own typeface (San Francisco) with weights; Android keeps Jakarta. */
export const font = (bold = false) =>
  IOS
    ? ({ fontWeight: bold ? "600" : "400" } as const)
    : ({ fontFamily: bold ? "JakartaBold" : "Jakarta" } as const);
