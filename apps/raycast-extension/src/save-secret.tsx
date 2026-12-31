import { Form, List } from "@raycast/api";
import { useEffect } from "react";
import { useProjects } from "./components/environments";
import { ErrorView, showError } from "./components/errors";
import { SecretForm } from "./components/secret-form";

export default function SaveSecret() {
  const { data, error, isLoading, revalidate } = useProjects();
  const failedRefresh = data && error;
  useEffect(() => {
    if (failedRefresh) showError(failedRefresh);
  }, [failedRefresh]);

  // Once the form shows, it stays: a failed refresh must not drop what someone typed.
  if (data) return <SecretForm projects={data} isLoading={isLoading} />;
  if (error && !isLoading) {
    return (
      <List searchBarPlaceholder="Save Secret">
        <ErrorView error={error} onRetry={revalidate} />
      </List>
    );
  }
  return <Form isLoading />;
}
