const {
  createShutdownResumeAdapter,
  registerShutdownResumeDeposit,
  GenerationJobManager,
} = require('@librechat/api');
const { shutdownResumeConfigSchema } = require('librechat-data-provider');
const methods = require('~/models');

/**
 * Fork (snotra): a reply cut by an update restart is resumed by the next instance.
 * At shutdown, the old instance queues one `shutdown-resume` delivery per generation it
 * still owns; the delivery's adapter decides, when it runs, whether the resume turn opens.
 * Setting: `snotra.shutdownResume` of librechat.yaml; absent, nothing is resumed.
 */

let adapter;

/** The setting with its defaults: the loaded config keeps librechat.yaml as written, so a block
 * written short would leave its bounds undefined (as `readGoalConfig` does for `/goal`). */
const withDefaults = (appConfig) => {
  const setting = appConfig?.config?.snotra?.shutdownResume;
  return setting == null ? undefined : shutdownResumeConfigSchema.parse(setting);
};

/** Read when the delivery runs, on the instance that delivers it. Required here, not at
 * load: the config service would otherwise load with the trigger service. */
const readShutdownResumeSetting = async () => {
  const { getAppConfig } = require('~/server/services/Config');
  const appConfig = await getAppConfig({ baseOnly: true });
  return withDefaults(appConfig);
};

/** The `prepareContinue` adapter of the `shutdown-resume` source, built on first use. */
const prepareShutdownResume = (envelope, context) => {
  adapter ??= createShutdownResumeAdapter({
    methods,
    getGenerationJob: (conversationId) => GenerationJobManager.getJob(conversationId),
    getConfig: readShutdownResumeSetting,
  });
  return adapter(envelope, context);
};

/**
 * Registers the shutdown tasks of the resumes: the deposit (pre-drain, after the generation
 * grace), and the release that makes them claimable once every generation settled (post-drain).
 * @param {{ appConfig?: import('@librechat/data-schemas').AppConfig, enqueue: (envelope: unknown) => Promise<unknown> }} options
 */
const registerShutdownResume = ({ appConfig, enqueue }) =>
  registerShutdownResumeDeposit({
    getConfig: () => withDefaults(appConfig),
    listOwnedActiveJobs: () => GenerationJobManager.listOwnedActiveJobs(),
    enqueue,
    expedite: methods.expediteAgentTriggerDeliveries,
    ownedJobsDrained: () => GenerationJobManager.ownedJobsDrainedAtShutdown,
  });

module.exports = { prepareShutdownResume, registerShutdownResume };
