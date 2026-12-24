export function Icon({
	name,
}: {
	name: "search" | "bookmark" | "arrow" | "settings" | "back" | "history" | "clear" | "reset";
}) {
	return (
		<svg
			width="16"
			height="16"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="1.5"
			strokeLinecap="round"
			strokeLinejoin="round"
			aria-hidden="true"
		>
			{name === "reset" ? (
				<path d="M3 10a9 9 0 1 1 2.6 8M3 4v6h6" />
			) : name === "clear" ? (
				<>
					<circle cx="12" cy="12" r="8" />
					<path d="m9 9 6 6m0-6-6 6" />
				</>
			) : name === "history" ? (
				<>
					<path d="M3 11a9 9 0 1 1 2.5 7M3 5v6h6" />
					<path d="M12 7v5l3 2" />
				</>
			) : name === "back" ? (
				<path d="M19 12H5m5-5-5 5 5 5" />
			) : name === "settings" ? (
				<>
					{/* Geometrically symmetric about x = 12 and y = 12: body and hub circles, four axis teeth and four
					    diagonal teeth at mirrored offsets (4.6 and 6.36 from the center). */}
					<circle cx="12" cy="12" r="6.5" />
					<circle cx="12" cy="12" r="3" />
					<path d="M12 5.5V3M12 18.5V21M5.5 12H3M18.5 12H21M7.4 7.4 5.64 5.64M16.6 16.6l1.76 1.76M16.6 7.4l1.76-1.76M7.4 16.6l-1.76 1.76" />
				</>
			) : name === "search" ? (
				<>
					<circle cx="10.75" cy="10.75" r="6.75" />
					<path d="m16 16 4 4" />
				</>
			) : name === "bookmark" ? (
				<path d="M6 20V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v15l-6-4z" />
			) : (
				<path d="M5 12h14m-5-5 5 5-5 5" />
			)}
		</svg>
	);
}
