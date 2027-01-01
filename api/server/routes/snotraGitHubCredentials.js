/** Fork (snotra) sre-git-push: the GitHub token of the person's account. */
const express = require('express');
const { createGitHubCredentialsHandlers } = require('@librechat/api');
const {
  getUserPluginAuthValue,
  updateUserPluginAuth,
  deleteUserPluginAuth,
} = require('~/server/services/PluginService');
const { requireJwtAuth, configMiddleware } = require('~/server/middleware');

const router = express.Router();
const handlers = createGitHubCredentialsHandlers({
  readUserCredential: getUserPluginAuthValue,
  saveUserCredential: (userId, authField, pluginKey, value, req) =>
    updateUserPluginAuth(userId, authField, pluginKey, value, req.config?.credentials?.writeFormat),
  removeUserCredential: deleteUserPluginAuth,
});

router.use(requireJwtAuth, configMiddleware);
router.get('/', handlers.read);
router.put('/', handlers.save);
router.delete('/', handlers.remove);

module.exports = router;
