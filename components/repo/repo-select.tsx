"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useDebounce } from "use-debounce";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useUser } from "@/contexts/user-context";
import { getGithubInstallationUrl } from "@/lib/github-app";
import { Button, buttonVariants } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSeparator
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { ChevronsUpDown, LockKeyhole, Search, Settings } from "lucide-react";
import { cn } from "@/lib/utils";
import { useIsBuilderView } from "@/lib/client-view";
import { requireApiSuccess } from "@/lib/api-client";
import { t, timeAgo } from "@/lib/i18n";

export function RepoSelect({
  onAccountSelect
}: {
  onAccountSelect?: (account: any) => void
}) {
  const { user } = useUser();
  // Builder view: GitHub login and not "Bekijk als klant". Otherwise this is the client screen.
  const isGithubUser = useIsBuilderView();
  const router = useRouter();

  const accounts = useMemo(() => {
    if (!user) return [];
    return user.accounts || [];
  }, [user]);

  const [selectedAccount, setSelectedAccount] = useState(accounts[0]);
  const [keyword, setKeyword] = useState("");
  const [debouncedKeyword] = useDebounce(
    selectedAccount?.repositorySelection === "all" ? keyword : "",
    500
  );
  const [results, setResults] = useState<any[] | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  const abortControllerRef = useRef<AbortController | null>(null);

  const searchResults = useMemo(() => {
    if (!results) return [];
    if (!isGithubUser || selectedAccount?.repositorySelection !== "all") {
      return results.filter((result: any) => result.repo.toLowerCase().includes(keyword.toLowerCase()));
    }
    return results;
  }, [results, keyword, selectedAccount, isGithubUser]);

  const selectedAccountInstallationUrl = useMemo(() => {
    if (!selectedAccount) return null;
    return getGithubInstallationUrl(selectedAccount);
  }, [selectedAccount]);

  const displayedKeyword = useMemo(() => {
    if (selectedAccount?.repositorySelection === "all") return debouncedKeyword.trim();
    return keyword.trim();
  }, [debouncedKeyword, keyword, selectedAccount]);

  useEffect(() => {
    const fetchResults = async () => {
      if (!selectedAccount) return;
  
      abortControllerRef.current?.abort();
      abortControllerRef.current = new AbortController();
      const signal = abortControllerRef.current.signal;
  
      setIsLoading(true);
      try {
        // Clients see one list of all their websites, whoever owns them; Jorrit picks an account.
        const fetchAccount = async (account: any) => {
          const params = new URLSearchParams({
            type: account.type,
            keyword: isGithubUser ? debouncedKeyword : "",
            repository_selection: account.repositorySelection
          });
          const response = await fetch(`/api/repos/${account.login}?${params.toString()}`, { signal });
          const data = await requireApiSuccess<{ status: string; data: any[]; message?: string }>(
            response,
            "Failed to fetch repos",
          );
          return data.data;
        };
        const lists = isGithubUser
          ? [await fetchAccount(selectedAccount)]
          : await Promise.all(
              accounts.filter((a: any, i: number) => accounts.findIndex((b: any) => b.login === a.login) === i).map(fetchAccount),
            );
        const seen = new Set<string>();
        setResults(lists.flat().filter((r: any) => {
          const key = `${r.owner}/${r.repo}`.toLowerCase();
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        }));
      } catch (error: any) {
        if (error.name !== "AbortError") {
          console.error(error);
          setResults([]);
        }
      } finally {
        setIsLoading(false);
      }
    };

    fetchResults();

    return () => {
      abortControllerRef.current?.abort();
    };
  }, [debouncedKeyword, selectedAccount, accounts, isGithubUser]);

  // A client with exactly one website goes straight to it.
  useEffect(() => {
    if (isGithubUser || isLoading || !results || results.length !== 1) return;
    router.replace(`/${results[0].owner}/${results[0].repo}`);
  }, [isGithubUser, isLoading, results, router]);

  // Clients: no account picker, and search only when the list is long.
  // (results is always the full list for clients, so typing never hides the box.)
  const showSearch = isGithubUser || (results?.length ?? 0) > 8;

  const resultsLoadingSkeleton = useMemo(() => (
    <ul>
      {[...Array(5)].map((_, index) => (
        <li key={index} className="flex gap-x-2 items-center border border-b-0 last:border-b first:rounded-t-md last:rounded-b-md px-3 py-2 text-sm">
          <Skeleton className="h-5 w-24 text-left rounded" />
          <Skeleton className="h-5 w-24 text-left rounded" />
          <Button variant="outline" size="xs" className="ml-auto" disabled>
            {t("Open")}
          </Button>
        </li>
      ))}
    </ul>
  ), []);

  return (
    <div className="flex flex-col gap-y-4">
      {showSearch && <div className="flex w-full max-w items-center gap-x-2">
        {isGithubUser && <ButtonGroup>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline">
                <img className="size-6 rounded" src={`https://github.com/${selectedAccount?.login}.png`} alt={`${selectedAccount?.login}'s avatar`}/>
                <span className="mr-2">{selectedAccount?.login}</span>
                <ChevronsUpDown className="ml-auto h-4 w-4 opacity-50"/>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              {accounts.map((account: any) => (
                <DropdownMenuItem
                  key={`${account.login}-${account.installationId}`}
                  onSelect={() => {
                    setSelectedAccount(account);
                    if (onAccountSelect) onAccountSelect(account);
                  }}
                >
                  <img className="size-6 rounded" src={`https://github.com/${account.login}.png`} alt={`${account.login}'s avatar`}/>
                  <span className="truncate">{account.login}</span>
                </DropdownMenuItem>
              ))}
              {isGithubUser &&
                <>
                  <DropdownMenuSeparator/>
                  <DropdownMenuItem asChild>
                    <Link href="/api/github-app/install">{t("Choose websites on GitHub")}</Link>
                  </DropdownMenuItem>
                </>
              }
            </DropdownMenuContent>
          </DropdownMenu>
          {isGithubUser && selectedAccountInstallationUrl && (
            <Tooltip>
              <TooltipTrigger asChild>
                <a
                  className={cn(
                    buttonVariants({ variant: "outline", size: "icon" })
                  )}
                  href={selectedAccountInstallationUrl}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={`Manage ${selectedAccount.login} installation settings on GitHub`}
                >
                  <Settings />
                </a>
              </TooltipTrigger>
              <TooltipContent sideOffset={6}>{t("Choose websites on GitHub")}</TooltipContent>
            </Tooltip>
          )}
        </ButtonGroup>}
        {showSearch && <div className="relative flex-1"> 
          <Input
            placeholder={t("Search websites")}
            className="pl-9"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
          />
          <Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 opacity-50 pointer-events-none"/>
        </div>}
      </div>}
      {isLoading || results === null
        ? resultsLoadingSkeleton
        : searchResults.length > 0
          ? <ul>
              {searchResults.map((result: any) => (
                <li key={`${result.owner}/${result.repo}`} className="flex gap-x-2 items-center border border-b-0 last:border-b first:rounded-t-md last:rounded-b-md px-3 py-2 text-sm">
                  <Link
                    className="truncate font-medium hover:underline"
                    href={`/${result.owner}/${result.repo}`}
                  >{result.repo}</Link>
                  {result.private && <LockKeyhole className="h-3 w-3 opacity-50"/>}
                  {result.updatedAt &&
                    <div className="text-muted-foreground truncate">{timeAgo(new Date(result.updatedAt))}</div>
                  }
                  <Link
                    className={cn("ml-auto", buttonVariants({ variant: "outline", size: "xs"}))}
                    href={`/${result.owner}/${result.repo}`}
                  >
                    {t("Open")}
                  </Link>
                </li>
              ))}
            </ul>
          : <Empty className="h-[206px] flex-none bg-accent p-4 md:p-6">
              <EmptyHeader>
                <EmptyTitle>{t("No websites found")}</EmptyTitle>
                <EmptyDescription>
                  {t("No website matches your search.")}
                </EmptyDescription>
              </EmptyHeader>
              {isGithubUser && selectedAccountInstallationUrl && (
                <EmptyContent>
                  <a
                    href={selectedAccountInstallationUrl}
                    target="_blank"
                    rel="noreferrer"
                    className={buttonVariants({ variant: "outline" })}
                  >
                    {t("Choose websites on GitHub")}
                  </a>
                </EmptyContent>
              )}
            </Empty>
      }
    </div>
  );
}
