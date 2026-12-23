import { isShutdownResumeInput } from 'librechat-data-provider';
import { useLocalize } from '~/hooks';

export const isShutdownResumeText = (text: string): boolean => isShutdownResumeInput(text);

/** Fork (snotra): the user turn the server opens to resume a reply cut by an update,
 * shown greyed out in the person's language, like a `/goal` relaunch. */
export default function ShutdownResumeText() {
  const localize = useLocalize();
  return <span className="text-text-secondary">{localize('com_ui_shutdown_resume')}</span>;
}
