const verifiedProviders = new Set(['google.com','apple.com','facebook.com','phone']);

export async function useSessionAuth(sdk, auth) {
  await sdk.setPersistence(auth, sdk.browserSessionPersistence);
  await auth.authStateReady();
}

export async function canOpenCustomerData(sdk, user) {
  if (!user) return false;
  const token = await sdk.getIdTokenResult(user);
  return token.claims.email_verified === true || verifiedProviders.has(token.signInProvider);
}
