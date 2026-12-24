import type { ComponentProps, ComponentRef } from 'react';
import { Text as NativeText, TextInput as NativeTextInput } from 'react-native';

/**
 * How far text may grow with the phone's font size (decision 0060). Text still
 * follows the setting, so it stays readable, but a large system font no longer
 * makes amounts, rows and tab names so big that a screen shows a third less.
 */
export const MAX_FONT_SCALE = 1.15;

/** React Native's Text, growing with the phone's font size only up to MAX_FONT_SCALE. */
export function Text(props: ComponentProps<typeof NativeText>) {
  return <NativeText maxFontSizeMultiplier={MAX_FONT_SCALE} {...props} />;
}
export type Text = ComponentRef<typeof NativeText>;

/** React Native's TextInput, growing with the phone's font size only up to MAX_FONT_SCALE. */
export function TextInput(props: ComponentProps<typeof NativeTextInput>) {
  return <NativeTextInput maxFontSizeMultiplier={MAX_FONT_SCALE} {...props} />;
}
export type TextInput = ComponentRef<typeof NativeTextInput>;
