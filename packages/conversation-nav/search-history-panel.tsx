import { useMessages } from "@earendil-works/pi-roam/v1/web";
import type { Ref } from "react";
import type { SearchTerm } from "./contract.ts";
import { Icon } from "./icons.tsx";
import { messages } from "./messages.ts";
import styles from "./navigator.module.css";

export function SearchHistoryPanel({
	terms,
	onPick,
	onClear,
	selected,
	onSelect,
	listRef,
	id,
}: {
	terms: readonly SearchTerm[];
	onPick(query: string): void;
	onClear(): void;
	selected: number;
	onSelect(index: number): void;
	listRef: Ref<HTMLDivElement>;
	id: string;
}) {
	const { t } = useMessages(messages);
	return (
		<section className={styles.queryHistory} data-search-history="" aria-label={t("searchHistoryTitle")}>
			<div className={styles.historyHeading}>
				<h3>{t("searchHistoryTitle")}</h3>
				<p>{t("searchHistoryHint")}</p>
				<button
					type="button"
					className={styles.resetButton}
					data-search-history-clear=""
					disabled={!terms.length}
					onClick={onClear}
				>
					{t("clearSearchHistory")}
				</button>
			</div>
			<div
				ref={listRef}
				id={`${id}-history-results`}
				role="listbox"
				aria-label={t("searchHistoryTitle")}
				className={styles.historyTerms}
			>
				{terms.map((term, index) => (
					<div
						key={term.query}
						role="option"
						tabIndex={-1}
						aria-selected={selected === index}
						id={`${id}-history-${index}`}
						className={styles.historyTerm}
						onPointerMove={() => onSelect(index)}
					>
						<button type="button" data-history-index={index} onClick={() => onPick(term.query)}>
							<Icon name="history" />
							<span>{term.query}</span>
							<Icon name="arrow" />
						</button>
					</div>
				))}
				{!terms.length && (
					<div className={styles.empty}>
						<Icon name="history" />
						<p>{t("noSearchHistory")}</p>
						<span>{t("noSearchHistoryHint")}</span>
					</div>
				)}
			</div>
		</section>
	);
}
