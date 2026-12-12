import type { AppConfig } from './app-config.js';
import countdownTimer from './countdown-timer/app.config.js';
import academybugs from './academybugs/app.config.js';
import bugeater from './bugeater/app.config.js';
import courseraRag from './coursera-rag/app.config.js';
import demoqa from './demoqa/app.config.js';
import eprimer from './eprimer/app.config.js';
import fakerestapi from './fakerestapi/app.config.js';
import juiceShop from './juice-shop/app.config.js';
import mcpa from './mcpa/app.config.js';
import petstore from './petstore/app.config.js';
import polymerShop from './polymer-shop/app.config.js';
import practicesoftwaretesting from './practicesoftwaretesting/app.config.js';
import todoFixture from './todo-fixture/app.config.js';
import webtestingcourse from './webtestingcourse/app.config.js';

/**
 * Every app under test, one folder each under apps/.
 *
 * To add an app: create apps/<name>/ with an app.config.ts and a tests/ folder,
 * then add it here. Nothing else needs editing — playwright.config.ts builds a
 * project, a web server and a test directory from this list.
 */
export const apps: AppConfig[] = [
  todoFixture,
  countdownTimer,
  academybugs,
  bugeater,
  courseraRag,
  demoqa,
  eprimer,
  fakerestapi,
  juiceShop,
  mcpa,
  petstore,
  polymerShop,
  practicesoftwaretesting,
  webtestingcourse,
];
