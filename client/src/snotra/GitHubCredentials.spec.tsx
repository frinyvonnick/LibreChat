import '@testing-library/jest-dom/extend-expect';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import GitHubCredentials, { GITHUB_CREDENTIALS_PATH } from './GitHubCredentials';

const mockRequest = { get: jest.fn(), put: jest.fn(), delete: jest.fn() };

jest.mock('librechat-data-provider', () => ({
  ...jest.requireActual('librechat-data-provider'),
  request: {
    get: (...args: unknown[]) => mockRequest.get(...args),
    put: (...args: unknown[]) => mockRequest.put(...args),
    delete: (...args: unknown[]) => mockRequest.delete(...args),
  },
}));
jest.mock('~/hooks', () => ({ useLocalize: () => (key: string) => key }));

/** A placeholder typed in the field; never a real token. */
const typedToken = `placeholder_${'t'.repeat(20)}`;

function renderCredentials() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  }
  return render(<GitHubCredentials />, { wrapper: Wrapper });
}

describe('the GitHub token of the account (fork snotra sre-git-push)', () => {
  beforeEach(() => {
    mockRequest.get.mockReset();
    mockRequest.put.mockReset();
    mockRequest.delete.mockReset();
  });

  test('says no token is saved, then saves the typed token and repositories', async () => {
    mockRequest.get.mockResolvedValue({ state: 'none', repositories: [] });
    mockRequest.put.mockResolvedValue({ state: 'saved', repositories: ['frinyvonnick/Snotra'] });
    renderCredentials();

    expect(await screen.findByText('com_snotra_github_token_none')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('com_snotra_github_token_label'), {
      target: { value: typedToken },
    });
    fireEvent.change(screen.getByLabelText('com_snotra_github_repositories_label'), {
      target: { value: 'frinyvonnick/Snotra' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'com_ui_save' }));

    await waitFor(() =>
      expect(mockRequest.put).toHaveBeenCalledWith(GITHUB_CREDENTIALS_PATH, {
        token: typedToken,
        repositories: 'frinyvonnick/Snotra',
      }),
    );
    expect(await screen.findByText('frinyvonnick/Snotra')).toBeInTheDocument();
    expect(screen.getByLabelText('com_snotra_github_token_label')).toHaveValue('');
  });

  test('shows the attached repositories of a saved token, and removes it', async () => {
    mockRequest.get.mockResolvedValue({ state: 'saved', repositories: ['frinyvonnick/Snotra'] });
    mockRequest.delete.mockResolvedValue({ state: 'none', repositories: [] });
    renderCredentials();

    expect(await screen.findByText('frinyvonnick/Snotra')).toBeInTheDocument();
    expect(screen.getByLabelText('com_snotra_github_repositories_label')).toHaveValue(
      'frinyvonnick/Snotra',
    );
    fireEvent.click(screen.getByRole('button', { name: 'com_snotra_github_token_remove' }));

    await waitFor(() => expect(mockRequest.delete).toHaveBeenCalledWith(GITHUB_CREDENTIALS_PATH));
    expect(await screen.findByText('com_snotra_github_token_none')).toBeInTheDocument();
  });

  test('says the token was refused, and keeps what was typed', async () => {
    mockRequest.get.mockResolvedValue({ state: 'none', repositories: [] });
    mockRequest.put.mockRejectedValue({
      response: { status: 400, data: { error: 'invalid_token' } },
    });
    renderCredentials();

    await screen.findByText('com_snotra_github_token_none');
    fireEvent.change(screen.getByLabelText('com_snotra_github_token_label'), {
      target: { value: 'short' },
    });
    fireEvent.change(screen.getByLabelText('com_snotra_github_repositories_label'), {
      target: { value: 'frinyvonnick/Snotra' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'com_ui_save' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('com_snotra_github_token_invalid');
    expect(screen.getByLabelText('com_snotra_github_token_label')).toHaveValue('short');
  });

  test('says a half-saved token is incomplete, prefills its repositories and offers to remove it', async () => {
    mockRequest.get.mockResolvedValue({ state: 'incomplete', repositories: ['owner/name'] });
    renderCredentials();

    expect(await screen.findByText('com_snotra_github_token_incomplete')).toBeInTheDocument();
    expect(screen.getByLabelText('com_snotra_github_repositories_label')).toHaveValue('owner/name');
    expect(
      screen.getByRole('button', { name: 'com_snotra_github_token_remove' }),
    ).toBeInTheDocument();
  });

  test('says the saved token cannot be read, and offers to remove it', async () => {
    mockRequest.get.mockResolvedValue({ state: 'unreadable', repositories: [] });
    renderCredentials();

    expect(await screen.findByText('com_snotra_github_token_unreadable')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'com_snotra_github_token_remove' }),
    ).toBeInTheDocument();
  });

  test('says the state could not be loaded when the read fails, never « no token »', async () => {
    mockRequest.get.mockRejectedValue({ response: { status: 500 } });
    renderCredentials();

    expect(await screen.findByText('com_snotra_github_token_load_error')).toBeInTheDocument();
    expect(screen.queryByText('com_snotra_github_token_none')).not.toBeInTheDocument();
  });
});
