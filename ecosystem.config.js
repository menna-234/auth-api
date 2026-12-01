// pm2 keeps the API running: restarts it if it crashes and brings it back after a reboot.
//   pm2 start ecosystem.config.js     first start
//   pm2 restart athar-api             after changing the code
//   pm2 logs athar-api                live logs (also saved in ./logs)
//   pm2 status                        is it running?
module.exports = {
    apps: [{
        name: "athar-api",
        script: "server.js",
        cwd: __dirname,
        exec_mode: "fork",
        autorestart: true,
        max_restarts: 20,
        restart_delay: 3000,          // wait 3s before restarting (e.g. SQL Server still starting)
        max_memory_restart: "400M",
        out_file: "./logs/api-out.log",
        error_file: "./logs/api-error.log",
        time: true,                   // timestamp every log line
        env: { NODE_ENV: "production" }
    }]
};
// ngrok is NOT run by pm2 (the Microsoft Store ngrok can't be started from pm2):
// Windows task "Athar ngrok" starts it at login. Manually: ngrok http 3000
