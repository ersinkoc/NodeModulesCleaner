import { type CommandHandler, type ParsedArgs } from '../../types/index';
import { webServer } from '../../web/server';
import { colors } from '../colors';
import { spawn } from 'child_process';

export const webCommand: CommandHandler = {
  name: 'web',
  description: 'Launch web interface',
  options: [
    {
      name: 'port',
      alias: 'p',
      type: 'number',
      description: 'Port to run the server on',
      default: 3001,
    },
    {
      name: 'open',
      alias: 'o',
      type: 'boolean',
      description: 'Open browser automatically (disable with --no-open)',
      default: true,
    },
    {
      name: 'host',
      type: 'string',
      description: 'Host/interface to bind to',
      default: 'localhost',
    },
  ],
  execute: async (args: ParsedArgs) => {
    const port = (args.options.port ?? 3001) as number;
    const host = (args.options.host || 'localhost') as string;
    const shouldOpen = args.options.open !== false;

    if (!Number.isInteger(port) || port < 0 || port > 65535) {
      console.error(colors.error(`Invalid port: ${port}`));
      process.exitCode = 2;
      return;
    }

    console.log(colors.cyan('Starting NodeModulesCleaner Web Interface...\n'));

    try {
      await webServer.start(port, host);

      const address = webServer.address();
      const actualPort = address && typeof address === 'object' ? address.port : port;
      const url = `http://${host.includes(':') ? `[${host}]` : host}:${actualPort}`;
      console.log(colors.success(`Web interface running at: ${colors.underline(url)}`));
      if (!['localhost', '127.0.0.1', '::1'].includes(host)) {
        console.log(
          colors.warning(
            'The web interface can delete node_modules directories; anyone who can reach this address can use it.'
          )
        );
      }
      console.log(colors.gray('\nPress Ctrl+C to stop the server\n'));

      if (shouldOpen) {
        openBrowser(url);
      }

      process.on('SIGINT', () => {
        void (async () => {
          console.log('\n' + colors.yellow('Shutting down server...'));
          await webServer.stop();
          process.exit(0);
        })();
      });
    } catch (caught) {
      const error = caught as NodeJS.ErrnoException;
      if (error.code === 'EADDRINUSE') {
        console.error(
          colors.error(`Port ${port} is already in use. Try a different port with --port`)
        );
      } else {
        console.error(colors.error(`Failed to start server: ${error.message}`));
      }
      process.exitCode = 1;
    }
  },
};

function openBrowser(url: string): void {
  // No shell: the URL is passed as a single argument.
  const [command, args] =
    process.platform === 'darwin'
      ? ['open', [url]]
      : process.platform === 'win32'
        ? ['cmd', ['/c', 'start', '""', url]]
        : ['xdg-open', [url]];

  try {
    const child = spawn(command, args, { stdio: 'ignore', detached: true });
    child.on('error', () => {
      console.log(colors.gray('Could not open browser automatically'));
    });
    child.unref();
  } catch {
    console.log(colors.gray('Could not open browser automatically'));
  }
}
