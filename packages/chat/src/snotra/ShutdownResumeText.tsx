import { useLocalize } from '@librechat/client';
import { isShutdownResumeInput } from 'librechat-data-provider';
import type { ReactNode } from 'react';

/** Fork (snotra): the user turn the server opens to resume a reply cut by an update. */
export const isShutdownResumeText = (text: string): boolean => isShutdownResumeInput(text);

/** That turn as the transcript shows it: greyed out, in the person's language, like a `/goal`
 * relaunch. */
export default function ShutdownResumeText(): ReactNode {
  const localize = useLocalize();
  return <span className="text-text-secondary">{localize('com_ui_shutdown_resume')}</span>;
}
