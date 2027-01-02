import '@testing-library/jest-dom/extend-expect';
import { useForm, FormProvider, useWatch } from 'react-hook-form';
import { render, screen, fireEvent } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { AgentForm } from '~/common';
import ComputerTools from './ComputerTools';

jest.mock('~/hooks', () => ({ useLocalize: () => (key: string) => key }));

/** Fork (snotra): the builder lists the tools of the PC one by one, as it lists an MCP server's. */
function OptionsProbe() {
  const value = useWatch<AgentForm>({ name: 'tool_options' });
  return <span data-testid="options">{JSON.stringify(value ?? null)}</span>;
}

function renderComputerTools(defaultValues: Partial<AgentForm> = {}) {
  function Wrapper({ children }: { children: ReactNode }) {
    const methods = useForm<AgentForm>({ defaultValues: defaultValues as AgentForm });
    return (
      <FormProvider {...methods}>
        {children}
        <OptionsProbe />
      </FormProvider>
    );
  }
  return render(<ComputerTools />, { wrapper: Wrapper });
}

const options = () => JSON.parse(screen.getByTestId('options').textContent ?? 'null');

describe('the tools of the PC in the agent builder', () => {
  test('checks every tool of an agent that only has execute_code', () => {
    renderComputerTools();

    for (const name of ['read_file', 'create_file', 'edit_file', 'bash_tool']) {
      expect(screen.getByTestId(`computer-tool-${name}`)).toBeChecked();
    }
    expect(options()).toBeNull();
  });

  test('offers no box for a tool the server never creates', () => {
    renderComputerTools();

    expect(screen.queryByTestId('computer-tool-run_tools_with_code')).toBeNull();
  });


  test('unchecking the command tool withdraws it and only it', () => {
    renderComputerTools({ tool_options: { bash_tool: { run_in_background: false } } });

    fireEvent.click(screen.getByTestId('computer-tool-bash_tool'));

    expect(screen.getByTestId('computer-tool-bash_tool')).not.toBeChecked();
    expect(options()).toEqual({ bash_tool: { run_in_background: false, enabled: false } });
  });

  test('checking a withdrawn tool again gives it back and leaves no trace', () => {
    renderComputerTools({ tool_options: { search_workspace: { enabled: false } } });
    expect(screen.getByTestId('computer-tool-search_workspace')).not.toBeChecked();

    fireEvent.click(screen.getByTestId('computer-tool-search_workspace'));

    expect(options()).toEqual({});
  });
});
