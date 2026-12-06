import { createApp } from './app.js';
import { ConfigService } from './config/config.service.js';

const app = await createApp();
app.enableShutdownHooks();
const config = app.get(ConfigService);
await app.listen(config.get('PORT'), config.get('HOST'));
