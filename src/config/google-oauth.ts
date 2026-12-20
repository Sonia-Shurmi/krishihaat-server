export type GoogleOAuthCredentials = {
  clientId: string;
  clientSecret: string;
};

const normalizeCredential = (value: string | undefined): string | undefined => {
  const credential = value?.trim();
  if (
    !credential ||
    /^(?:replace[-_ ]with[-_ ]|your[-_ ]|placeholder(?:[-_ ]|$)|change[-_ ]?me(?:[-_ ]|$)|example(?:[-_ ]|$)|<[^>]+>)/i.test(
      credential,
    )
  ) {
    return undefined;
  }

  return credential;
};

export const resolveGoogleOAuthCredentials = (
  clientId: string | undefined,
  clientSecret: string | undefined,
): GoogleOAuthCredentials | undefined => {
  const normalizedClientId = normalizeCredential(clientId);
  const normalizedClientSecret = normalizeCredential(clientSecret);

  if (!normalizedClientId || !normalizedClientSecret) {
    return undefined;
  }

  return {
    clientId: normalizedClientId,
    clientSecret: normalizedClientSecret,
  };
};
