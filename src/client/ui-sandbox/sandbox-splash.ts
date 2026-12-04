import { mountSplash } from '../ui/splash';
import { installMockServer } from './mock-server';

installMockServer();
const root = document.getElementById('app');
if (root) mountSplash(root);
