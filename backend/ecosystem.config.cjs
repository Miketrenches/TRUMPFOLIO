/**
 * PM2 process manifest.
 *
 *   pm2 start ecosystem.config.cjs
 *   pm2 logs trumpfolio
 *   pm2 restart trumpfolio
 *   pm2 save
 *
 * PM2 daemonises the bot, restarts it on crash, and rotates its logs.
 */

module.exports = {
  apps: [
    {
      name:        'trumpfolio',
      script:      'dist/cron.js',
      interpreter: 'node',
      node_args:   '--enable-source-maps',
      cwd:         __dirname,
      env: {
        NODE_ENV: 'production',
      },
      max_memory_restart: '512M',
      autorestart:        true,
      restart_delay:      5000,
      kill_timeout:       10000,
      time:               true,
      out_file: 'logs/out.log',
      error_file: 'logs/err.log',
      merge_logs: true,
    },
  ],
};
