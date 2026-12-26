import { WifiOff } from 'lucide-react-native';
import type { ApiError } from '~/lib/api.ts';
import { Empty } from '~/ui/card.tsx';

/** In place of a query's content while there's none yet: loading, or what went wrong. */
export function QueryState({ error, retry }: { error?: ApiError; retry: () => void }) {
	if (!error) return <Empty loading />;
	return (
		<Empty
			icon={WifiOff}
			title="Couldn't load this"
			description={error.message}
			action={{ label: 'Try again', onPress: retry }}
		/>
	);
}
