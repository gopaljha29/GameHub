// Loaded only into the server the reward tests start: lets a test move that server's clock.
let ahead = 0;
const real = Date.now;
Date.now = () => real() + ahead;
process.on('message', (ms) => { ahead += ms; process.send(ahead); });
