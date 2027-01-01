import { useEffect, useState } from 'react';
import { request } from 'librechat-data-provider';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Input, Label, SecretInput, Spinner } from '@librechat/client';
import type { FormEvent } from 'react';
import type { TranslationKeys } from '~/hooks/useLocalize';
import { useLocalize } from '~/hooks';

/**
 * Fork (snotra) sre-git-push: the « GitHub token » of the account. The token goes to the sandbox
 * executor with each code call, never into the sandbox, and lets it clone the attached
 * repositories (and, for the SRE agent, push a sre/ branch, or main to ship to production, under
 * an approval card). The server never sends the token back: the row says only its state (none,
 * saved, half saved, unreadable), and for which repositories.
 */
export const GITHUB_CREDENTIALS_PATH = '/api/snotra/github-credentials';
const QUERY_KEY = ['snotraGitHubCredentials'];

type GitHubCredentialsStatus = {
  state: 'none' | 'saved' | 'incomplete' | 'unreadable';
  repositories: string[];
};

const stateKeys: Record<Exclude<GitHubCredentialsStatus['state'], 'saved'>, TranslationKeys> = {
  none: 'com_snotra_github_token_none',
  incomplete: 'com_snotra_github_token_incomplete',
  unreadable: 'com_snotra_github_token_unreadable',
};

const errorKeys: Record<string, TranslationKeys> = {
  invalid_token: 'com_snotra_github_token_invalid',
  invalid_repositories: 'com_snotra_github_repositories_invalid',
};
const unexpectedErrorKey: TranslationKeys = 'com_snotra_github_token_error';

function errorKeyOf(error: unknown): TranslationKeys {
  const code = (error as { response?: { data?: { error?: string } } })?.response?.data?.error;
  return (code != null ? errorKeys[code] : undefined) ?? unexpectedErrorKey;
}

export default function GitHubCredentials() {
  const localize = useLocalize();
  const queryClient = useQueryClient();
  const [token, setToken] = useState('');
  const [repositories, setRepositories] = useState('');
  const [errorKey, setErrorKey] = useState<TranslationKeys>();
  const status = useQuery<GitHubCredentialsStatus>(
    QUERY_KEY,
    () => request.get(GITHUB_CREDENTIALS_PATH) as Promise<GitHubCredentialsStatus>,
  );
  const savedRepositories = status.data?.repositories.join(', ');
  useEffect(() => {
    if (savedRepositories != null) setRepositories(savedRepositories);
  }, [savedRepositories]);
  const onSuccess = (next: GitHubCredentialsStatus) => {
    queryClient.setQueryData(QUERY_KEY, next);
    setErrorKey(undefined);
    setToken('');
  };
  const onError = (error: unknown) => setErrorKey(errorKeyOf(error));
  const save = useMutation(
    (body: { token: string; repositories: string }) =>
      request.put(GITHUB_CREDENTIALS_PATH, body) as Promise<GitHubCredentialsStatus>,
    { onSuccess, onError },
  );
  const remove = useMutation(
    () => request.delete(GITHUB_CREDENTIALS_PATH) as Promise<GitHubCredentialsStatus>,
    { onSuccess, onError },
  );
  const busy = save.isLoading || remove.isLoading;

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    save.mutate({ token: token.trim(), repositories: repositories.trim() });
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <Label variant="row">{localize('com_snotra_github_token_title')}</Label>
          {status.isError ? (
            <p className="text-text-destructive text-xs" role="alert">
              {localize('com_snotra_github_token_load_error')}
            </p>
          ) : (
            status.data != null && (
              <p className="text-text-secondary text-xs">
                {status.data.state === 'saved'
                  ? status.data.repositories.join(', ')
                  : localize(stateKeys[status.data.state])}
              </p>
            )
          )}
        </div>
        {status.data != null && status.data.state !== 'none' && (
          <Button type="button" variant="outline" disabled={busy} onClick={() => remove.mutate()}>
            {localize('com_snotra_github_token_remove')}
          </Button>
        )}
      </div>
      <form className="space-y-2" onSubmit={handleSubmit}>
        <Label htmlFor="snotra-github-token" className="font-medium">
          {localize('com_snotra_github_token_label')}
        </Label>
        <SecretInput
          id="snotra-github-token"
          autoComplete="off"
          value={token}
          onChange={(event) => setToken(event.target.value)}
          disabled={busy}
        />
        <Label htmlFor="snotra-github-repositories" className="font-medium">
          {localize('com_snotra_github_repositories_label')}
        </Label>
        <Input
          id="snotra-github-repositories"
          placeholder="owner/repository"
          value={repositories}
          onChange={(event) => setRepositories(event.target.value)}
          disabled={busy}
        />
        {errorKey && (
          <p className="text-text-destructive text-sm" role="alert">
            {localize(errorKey)}
          </p>
        )}
        <Button
          type="submit"
          variant="submit"
          disabled={busy || token.trim() === '' || repositories.trim() === ''}
        >
          {save.isLoading && <Spinner className="size-4" aria-hidden="true" />}
          {localize('com_ui_save')}
        </Button>
      </form>
    </div>
  );
}
