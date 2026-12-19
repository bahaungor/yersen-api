const express = require('express');

const createRouter = () => {
  const router = express.Router();
  router.use((req, res, next) => {
    req._routePrefix = req.baseUrl;
    next();
  });
  return router;
};

module.exports = { createRouter };
