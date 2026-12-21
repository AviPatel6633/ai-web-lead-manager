# 11.3-11.4: the AWS setup for docs/Phase-11-Design.md, shape B.
# Never applied by the build; read README.md before the first `terraform apply`.
terraform {
  required_version = ">= 1.9"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.6"
    }
  }
  # State in S3 (create the bucket once by hand; see README.md). Commented out so
  # `terraform init` works before the bucket exists.
  # backend "s3" {
  #   bucket       = "lead-manager-terraform-state-<account id>"
  #   key          = "production/terraform.tfstate"
  #   region       = "ap-south-1"
  #   use_lockfile = true
  #   encrypt      = true
  # }
}

provider "aws" {
  region = var.region
  default_tags {
    tags = {
      Project     = "lead-manager"
      Environment = var.environment
      ManagedBy   = "terraform"
    }
  }
}
