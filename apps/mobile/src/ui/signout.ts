// Signing out asks first on the phone too (the menu and Settings), with the
// same wording as the web's title (packages/shared, SIGN_OUT_TITLE): the
// system's own question box, Cancel or Sign out. Sign out is marked
// destructive: iOS shows it in red, Android shows its usual buttons
// (garp-header-signout M2).
import { SIGN_OUT_PHONE_TEXT, SIGN_OUT_TITLE } from '@nami/shared';
import { Alert } from 'react-native';

export function askSignOut(onConfirm: () => void): void {
  Alert.alert(SIGN_OUT_TITLE, SIGN_OUT_PHONE_TEXT, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Sign out', style: 'destructive', onPress: onConfirm },
  ]);
}
