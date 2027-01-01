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
    mockRequest.get.mockResolvedValue({ saved: false, repositories: [] });
    mockRequest.put.mockResolvedValue({ saved: true, repositories: ['frinyvonnick/Snotra'] });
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
    mockRequest.get.mockResolvedValue({ saved: true, repositories: ['frinyvonnick/Snotra'] });
    mockRequest.delete.mockResolvedValue({ saved: false, repositories: [] });
    renderCredentials();

    expect(await screen.findByText('frinyvonnick/Snotra')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'com_snotra_github_token_remove' }));

    await waitFor(() => expect(mockRequest.delete).toHaveBeenCalledWith(GITHUB_CREDENTIALS_PATH));
    expect(await screen.findByText('com_snotra_github_token_none')).toBeInTheDocument();
  });

  test('says the token was refused, and keeps what was typed', async () => {
    mockRequest.get.mockResolvedValue({ saved: false, repositories: [] });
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
});
